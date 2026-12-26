/**
 * One-time scaffold helper for module-first MVC folders.
 * Safe to re-run: existing files are left unchanged.
 */
const fs = require('fs');
const path = require('path');

const modules = [
  { name: 'auth', title: 'Auth', route: 'auth' },
  { name: 'users', title: 'Users', route: 'users' },
  { name: 'roles', title: 'Roles', route: 'roles' },
  { name: 'employees', title: 'Employees', route: 'employees' },
  { name: 'organization', title: 'Organization', route: 'organization' },
  { name: 'documents', title: 'Documents', route: 'documents' },
  { name: 'shifts', title: 'Shifts', route: 'shifts' },
  { name: 'devices', title: 'Devices', route: 'devices' },
  { name: 'punches', title: 'Punches', route: 'punches' },
  { name: 'attendance', title: 'Attendance', route: 'attendance' },
  { name: 'corrections', title: 'Corrections', route: 'corrections' },
  { name: 'leaves', title: 'Leaves', route: 'leaves' },
  { name: 'payroll', title: 'Payroll', route: 'payroll' },
  { name: 'tasks', title: 'Tasks', route: 'tasks' },
  { name: 'dashboard', title: 'Dashboard', route: 'dashboard' },
  { name: 'reports', title: 'Reports', route: 'reports' },
  { name: 'settings', title: 'Settings', route: 'settings' },
  { name: 'notifications', title: 'Notifications', route: 'notifications' },
  { name: 'audit', title: 'Audit', route: 'audit' },
  { name: 'realtime', title: 'Realtime', route: 'realtime' },
];

const layers = ['controllers', 'models', 'views', 'services', 'routes', 'validators', 'constants'];

const modulesRoot = path.join(__dirname, '..', 'src', 'modules');

function writeIfMissing(filePath, contents) {
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, contents, 'utf8');
  }
}

function pascalCase(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

for (const module of modules) {
  const moduleDir = path.join(modulesRoot, module.name);
  fs.mkdirSync(moduleDir, { recursive: true });

  for (const layer of layers) {
    fs.mkdirSync(path.join(moduleDir, layer), { recursive: true });
  }

  const className = pascalCase(module.name);

  writeIfMissing(
    path.join(moduleDir, 'controllers', `${module.name}.controller.js`),
    `const ${module.name}Service = require('../services/${module.name}.service');
const ${module.name}View = require('../views/${module.name}.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class ${className}Controller {
  getStatus = asyncHandler(async (req, res) => {
    const status = await ${module.name}Service.getStatus();
    return success(res, {
      message: '${module.title} module is ready',
      data: ${module.name}View.status(status),
    });
  });
}

module.exports = new ${className}Controller();
`
  );

  writeIfMissing(
    path.join(moduleDir, 'services', `${module.name}.service.js`),
    `const ${module.name}Model = require('../models/${module.name}.model');
const ${module.name}Constants = require('../constants/${module.name}.constants');

class ${className}Service {
  async getStatus() {
    return ${module.name}Model.getStatus(${module.name}Constants.MODULE_NAME);
  }
}

module.exports = new ${className}Service();
`
  );

  writeIfMissing(
    path.join(moduleDir, 'models', `${module.name}.model.js`),
    `/**
 * ${module.title} data access.
 * Prisma queries for this module belong here.
 */
class ${className}Model {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new ${className}Model();
`
  );

  writeIfMissing(
    path.join(moduleDir, 'views', `${module.name}.view.js`),
    `function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

module.exports = {
  status,
};
`
  );

  writeIfMissing(
    path.join(moduleDir, 'validators', `${module.name}.validator.js`),
    `/**
 * ${module.title} request validators.
 * Add Zod schemas here as endpoints are implemented.
 */
module.exports = {};
`
  );

  writeIfMissing(
    path.join(moduleDir, 'constants', `${module.name}.constants.js`),
    `const MODULE_NAME = '${module.name}';
const ROUTE_PREFIX = '/${module.route}';

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
};
`
  );

  writeIfMissing(
    path.join(moduleDir, 'routes', `${module.name}.routes.js`),
    `const { Router } = require('express');
const ${module.name}Controller = require('../controllers/${module.name}.controller');

const router = Router();

router.get('/status', ${module.name}Controller.getStatus);

module.exports = router;
`
  );

  writeIfMissing(
    path.join(moduleDir, 'index.js'),
    `const routes = require('./routes/${module.name}.routes');
const constants = require('./constants/${module.name}.constants');
const service = require('./services/${module.name}.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
`
  );
}

const registry = modules
  .map((module) => `const ${module.name}Module = require('../modules/${module.name}');`)
  .join('\n');

const mounts = modules
  .map((module) => `  { path: ${module.name}Module.routePrefix, router: ${module.name}Module.routes },`)
  .join('\n');

const registryFile = `/**
 * Central API route registry.
 * Each module exposes its own router from src/modules/<module>/index.js
 */
${registry}

const moduleRouters = [
${mounts}
];

module.exports = {
  moduleRouters,
};
`;

writeIfMissing(path.join(__dirname, '..', 'src', 'routes', 'index.js'), registryFile);

console.log(`Scaffolded ${modules.length} modules.`);
