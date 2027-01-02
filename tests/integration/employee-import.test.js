process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const ExcelJS = require('exceljs');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { runWithTenantAsync } = require('../../src/common/tenant/context');
const importModel = require('../../src/modules/employees/models/employee-import.model');
const { createCompanyFixture } = require('../helpers/company');

const app = createApp();
const HEADER = 'employeeCode,firstName,lastName,email,phone,departmentCode,designationCode,reportingManagerCode,dateOfJoining,employmentType';
const COLUMNS = HEADER.split(',');

let f;
let other;
let hr;
let manager;
let worker;
let boss;
let staff;
let outsider;

const row = (code, extra = {}) => ({
  employeeCode: code,
  firstName: 'Asha',
  lastName: 'Verma',
  email: `${code.toLowerCase()}@example.com`,
  phone: '9876543210',
  departmentCode: 'FIX_DEPT',
  designationCode: 'FIX_ROLE',
  reportingManagerCode: '',
  dateOfJoining: '2026-04-01',
  employmentType: 'FULL_TIME',
  ...extra,
});
const csv = (...rows) => Buffer.from([HEADER, ...rows.map((r) => COLUMNS.map((c) => r[c]).join(','))].join('\r\n'));

async function xlsx(build) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Employees');
  sheet.addRow(COLUMNS);
  build(sheet);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const upload = (content, name = 'staff.csv', { token = f.admin, query = '', field = 'file' } = {}) =>
  f.api('post', `/employees/import${query}`, token).attach(field, content, name);

const find = (employeeCode, company = f) =>
  getRequiredPrisma().employee.findFirst({ where: { companyId: company.companyId, employeeCode } });

const binary = (res, done) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => done(null, Buffer.concat(chunks)));
};

/** Minimal zip with one deflated entry whose declared size can be forged. */
function zipWith(name, content, declared = content.length) {
  const data = zlib.deflateRawSync(content);
  const file = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(declared, 22);
  local.writeUInt16LE(file.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(declared, 24);
  central.writeUInt16LE(file.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + file.length, 12);
  end.writeUInt32LE(30 + file.length + data.length, 16);
  return Buffer.concat([local, file, data, central, file, end]);
}

describe('Employee self profile and import', () => {
  before(async () => {
    await connectDatabase();
    f = await createCompanyFixture(app);
    other = await createCompanyFixture(app);
    hr = await f.user('HR');
    manager = await f.user('MANAGER');
    worker = await f.user('EMPLOYEE');
    boss = await f.employee({ login: manager });
    staff = await f.employee({ login: worker, managerId: boss.id });
    outsider = await other.employee();
    await getRequiredPrisma().employee.update({ where: { id: outsider.id }, data: { employeeCode: 'OUTSIDE' } });
    await other.ok('post', '/organization/departments', { name: 'Other Dept', code: 'OTHER_DEPT' });
    const prisma = getRequiredPrisma();
    await prisma.department.create({ data: { companyId: f.companyId, name: 'Old Dept', code: 'OLD_DEPT', isActive: false } });
    await prisma.designation.create({ data: { companyId: f.companyId, name: 'Old Role', code: 'OLD_ROLE', isActive: false } });
  });

  after(async () => {
    await f?.destroy();
    await other?.destroy();
    await disconnectDatabase();
  });

  it('returns the caller profile in the same shape as the detail endpoint', async () => {
    const mine = await f.api('get', '/employees/me', worker.token);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.deepEqual(mine.body.data, await f.ok('get', `/employees/${staff.id}`));
    assert.equal((await f.api('get', `/employees/${staff.id}`, worker.token)).status, 403);
  });

  it('returns 404 without a linked active employee', async () => {
    const none = await f.api('get', '/employees/me');
    assert.equal(none.status, 404);
    assert.equal(none.body.message, 'No employee record is linked to this login');

    const account = await f.user('EMPLOYEE');
    const gone = await f.employee({ login: account });
    await getRequiredPrisma().employee.update({ where: { id: gone.id }, data: { isActive: false } });
    const inactive = await f.api('get', '/employees/me', account.token);
    assert.equal(inactive.status, 404);
    assert.equal(inactive.body.message, 'No employee record is linked to this login');
    assert.equal((await f.api('get', '/employees/me', f.platform)).status, 403);
  });

  it('limits import to ADMIN and HR', async () => {
    for (const { token } of [manager, worker]) {
      assert.equal((await f.api('get', '/employees/import/template', token)).status, 403);
      assert.equal((await upload(csv(row('NOPE')), 'a.csv', { token })).status, 403);
    }
  });

  it('downloads templates that the importer can read', async () => {
    const text = await f.api('get', '/employees/import/template?format=csv', hr.token);
    assert.equal(text.status, 200);
    assert.match(text.headers['content-disposition'], /attachment; filename="employee-import-template.csv"/);
    assert.ok(text.text.includes(HEADER));

    const book = await f.api('get', '/employees/import/template').buffer(true).parse(binary);
    assert.equal(book.status, 200);
    assert.match(book.headers['content-type'], /spreadsheetml/);
    const check = await upload(book.body, 't.xlsx', { query: '?dryRun=true' });
    assert.equal(check.status, 200, JSON.stringify(check.body));
    assert.equal(check.body.data.totalRows, 1);
    assert.deepEqual(check.body.data.errors.map((e) => e.field).sort(), ['departmentCode', 'designationCode']);

    assert.equal((await f.api('get', '/employees/import/template?format=pdf')).status, 422);
  });

  it('validates without saving on a dry run', async () => {
    const good = await upload(csv(row('DRY1')), 'a.csv', { query: '?dryRun=true' });
    assert.equal(good.status, 200, JSON.stringify(good.body));
    assert.equal(good.body.data.valid, true);
    assert.equal(await find('DRY1'), null);

    const bad = await upload(csv(row('DRY2', { email: 'nope' })), 'a.csv', { query: '?dryRun=true' });
    assert.equal(bad.status, 200);
    assert.equal(bad.body.data.valid, false);
    assert.equal(bad.body.data.errors[0].field, 'email');
    assert.equal((await upload(csv(row('DRY1')), 'a.csv', { query: '?dryRun=yes' })).status, 422);
  });

  it('imports CSV with managers in any order and creates no logins', async () => {
    const users = await getRequiredPrisma().user.count({ where: { companyId: f.companyId } });
    const body = csv(
      row('c-3', { reportingManagerCode: 'C-2', phone: '' }),
      row('C-2', { reportingManagerCode: 'C-1', employmentType: 'part time' }),
      row('C-1', { reportingManagerCode: boss.employeeCode, departmentCode: 'fix_dept' }),
      row('OUTSIDE')
    );
    const response = await upload(Buffer.concat([Buffer.from('\uFEFF'), body]), 'STAFF.CSV', { token: hr.token });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.data.importedCount, 4);
    const [one, two, three] = await Promise.all(['C-1', 'C-2', 'C-3'].map((code) => find(code)));
    assert.equal(one.reportingManagerId, boss.id);
    assert.equal(two.reportingManagerId, one.id);
    assert.equal(three.reportingManagerId, two.id);
    assert.equal(three.phone, null);
    assert.equal(two.employmentType, 'PART_TIME');
    assert.equal(one.userId, null);
    assert.equal(await getRequiredPrisma().user.count({ where: { companyId: f.companyId } }), users);
  });

  it('accepts header aliases and omitted optional columns', async () => {
    const body = 'Emp Code,First Name,Surname,E-mail,Department,Designation,DOJ,Employment Type\n\nAL1,"Asha, K",Rao,al1@example.com,FIX_DEPT,FIX_ROLE,2026-05-01,INTERN\n';
    const response = await upload(Buffer.from(body));
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.data.employees[0].row, 3);
    assert.equal((await find('AL1')).firstName, 'Asha, K');
  });

  it('reads Excel cell types', async () => {
    const body = await xlsx((sheet) => {
      sheet.addRow([
        1001,
        { richText: [{ text: 'Ri' }, { text: 'ya', font: { bold: true } }] },
        { formula: '"Sh"&"ah"', result: 'Shah' },
        { text: 'riya@example.com', hyperlink: 'mailto:riya@example.com' },
        919876543210,
        'FIX_DEPT',
        'FIX_ROLE',
        null,
        new Date(Date.UTC(2026, 3, 15)),
        'CONTRACT',
      ]);
      sheet.getRow(5).values = COLUMNS.map((c) => row('X2')[c] || null);
      sheet.getCell('I5').value = 46113;
    });
    const response = await upload(body, 'staff.xlsx');
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const saved = await find('1001');
    assert.equal(saved.firstName, 'Riya');
    assert.equal(saved.lastName, 'Shah');
    assert.equal(saved.email, 'riya@example.com');
    assert.equal(saved.phone, '919876543210');
    assert.equal(saved.dateOfJoining.toISOString().slice(0, 10), '2026-04-15');
    assert.equal((await find('X2')).dateOfJoining.toISOString().slice(0, 10), '2026-04-01');
  });

  it('rejects formulas without a saved result', async () => {
    const body = await xlsx((sheet) => {
      sheet.addRow(COLUMNS.map((c) => row('X3')[c] || null));
      sheet.getCell('B2').value = { formula: 'A1' };
    });
    const response = await upload(body, 'staff.xlsx');
    assert.equal(response.status, 422, JSON.stringify(response.body));
    assert.equal(response.body.details.errors.length, 1);
    assert.equal(response.body.details.errors[0].field, 'firstName');
  });

  it('reports every row error and saves nothing', async () => {
    const gone = await f.employee();
    await getRequiredPrisma().employee.update({ where: { id: gone.id }, data: { isActive: false } });
    const cases = [
      [row('E1'), null],
      [row('E1', { email: 'e1b@example.com' }), 'employeeCode'],
      [row('E3', { email: 'e1@example.com' }), 'email'],
      [row(boss.employeeCode), 'employeeCode'],
      [row('E5', { email: boss.email }), 'email'],
      [row('E6', { departmentCode: 'OLD_DEPT' }), 'departmentCode'],
      [row('E7', { designationCode: 'OLD_ROLE' }), 'designationCode'],
      [row('E8', { departmentCode: 'OTHER_DEPT' }), 'departmentCode'],
      [row('E9', { reportingManagerCode: 'MISSING' }), 'reportingManagerCode'],
      [row('E10', { reportingManagerCode: 'E10' }), 'reportingManagerCode'],
      [row('E11', { reportingManagerCode: 'E12' }), 'reportingManagerCode'],
      [row('E12', { reportingManagerCode: 'E11' }), 'reportingManagerCode'],
      [row('E13', { reportingManagerCode: gone.employeeCode }), 'reportingManagerCode'],
      [row('E14', { reportingManagerCode: staff.employeeCode }), 'reportingManagerCode'],
      [row('E15', { dateOfJoining: '2026-02-30' }), 'dateOfJoining'],
      [row('E16', { firstName: '' }), 'firstName'],
      [row('E17', { employmentType: 'TEMP' }), 'employmentType'],
    ];
    const response = await upload(csv(...cases.map(([r]) => r)));
    assert.equal(response.status, 422, JSON.stringify(response.body));
    const { errors } = response.body.details;
    assert.deepEqual(
      errors.map((e) => [e.row, e.field]),
      cases.map(([, field], i) => [i + 2, field]).filter(([, field]) => field)
    );
    assert.ok(errors.every((e) => typeof e.message === 'string' && e.message));
    assert.equal(await find('E1'), null);
  });

  it('rejects bad headers, empty data, and more than 500 rows', async () => {
    const many = csv(...Array.from({ length: 501 }, (_, i) => row(`M${i}`)));
    for (const body of [Buffer.from('foo,bar\n1,2'), Buffer.from(HEADER), many]) {
      const response = await upload(body);
      assert.equal(response.status, 422, JSON.stringify(response.body));
      assert.ok(response.body.details.errors.length > 0);
    }
  });

  it('rejects bad uploads with 4xx', async () => {
    const good = await xlsx((sheet) => sheet.addRow(COLUMNS.map((c) => row('Z1')[c] || null)));
    const expect = async (call, status) => {
      const response = await call;
      assert.equal(response.status, status, JSON.stringify(response.body));
      assert.equal(response.body.code, 'FILE_UPLOAD_ERROR');
    };
    await expect(f.api('post', '/employees/import').send({}), 400);
    await expect(f.api('post', '/employees/import').field('note', 'x'), 400);
    await expect(upload(csv(row('Z1')), 'a.csv', { field: 'other' }), 400);
    await expect(upload(csv(row('Z1'))).attach('file', csv(row('Z2')), 'b.csv'), 400);
    await expect(upload(Buffer.alloc(0)), 400);
    await expect(upload(csv(row('Z1')), 'a.txt'), 415);
    await expect(upload(Buffer.alloc(2 * 1024 * 1024 + 10, 'a')), 413);
    await expect(upload(csv(row('Z1')), 'a.xlsx'), 400);
    await expect(upload(good.subarray(0, good.length - 100), 'a.xlsx'), 400);
    await expect(upload(good, 'a.csv'), 400);
    await expect(upload(Buffer.from(`${HEADER}\n"open`)), 400);
    await expect(
      f.api('post', '/employees/import').set('Content-Type', 'multipart/form-data; boundary=x').send('--x\r\nbroken'),
      400
    );
  });

  it('rejects zip bombs', async () => {
    const bomb = await upload(zipWith('xl/workbook.xml', Buffer.alloc(21 * 1024 * 1024)), 'bomb.xlsx');
    assert.equal(bomb.status, 413, JSON.stringify(bomb.body));

    const forged = await xlsx(() => {});
    const offset = forged.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    forged.writeUInt32LE(10, offset + 24);
    const response = await upload(forged, 'forged.xlsx');
    assert.equal(response.status, 413, JSON.stringify(response.body));
  });

  it('returns 409 and rolls back when a duplicate appears during the insert', async () => {
    const base = {
      firstName: 'Race',
      lastName: 'Case',
      departmentId: f.department.id,
      designationId: boss.designation.id,
      reportingManagerId: null,
      dateOfJoining: new Date('2026-04-01T00:00:00Z'),
      employmentType: 'FULL_TIME',
    };
    const batches = [
      [{ ...base, id: crypto.randomUUID(), employeeCode: 'RACE1', email: 'race1@example.com' }],
      [{ ...base, id: crypto.randomUUID(), employeeCode: boss.employeeCode, email: 'race2@example.com' }],
    ];
    await assert.rejects(
      runWithTenantAsync({ companyId: f.companyId }, () => importModel.insertAll(batches)),
      (error) => error.statusCode === 409
    );
    assert.equal(await find('RACE1'), null);
  });

  it('imports 500 rows in one request', async () => {
    const rows = Array.from({ length: 500 }, (_, i) => row(`B${i}`, { reportingManagerCode: i ? 'B0' : '' }));
    const response = await upload(csv(...rows));
    assert.equal(response.status, 201, JSON.stringify(response.body).slice(0, 500));
    assert.equal(response.body.data.importedCount, 500);
  });
});
