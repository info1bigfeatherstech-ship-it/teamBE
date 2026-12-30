function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(number)));
}

function statusFromProgress(status, progressPercent) {
  if (status === 'CANCELLED') {
    return { status, progressPercent: clampPercent(progressPercent) };
  }
  if (status === 'DONE') {
    return { status: 'DONE', progressPercent: 100 };
  }
  if (status === 'TODO' && clampPercent(progressPercent) === 0) {
    return { status: 'TODO', progressPercent: 0 };
  }
  if (status === 'BLOCKED') {
    return { status: 'BLOCKED', progressPercent: clampPercent(progressPercent) };
  }
  const percent = clampPercent(progressPercent);
  if (percent >= 100) {
    return { status: 'DONE', progressPercent: 100 };
  }
  return { status: 'IN_PROGRESS', progressPercent: percent };
}

function deriveTaskStatus(assignees = []) {
  const active = assignees.filter((row) => row.status !== 'CANCELLED');
  if (active.length === 0) {
    return 'TODO';
  }
  if (active.every((row) => row.status === 'DONE')) {
    return 'DONE';
  }
  if (active.some((row) => row.status === 'BLOCKED')) {
    return 'BLOCKED';
  }
  if (active.some((row) => row.status === 'IN_PROGRESS' || row.progressPercent > 0)) {
    return 'IN_PROGRESS';
  }
  return 'TODO';
}

function averageProgress(assignees = []) {
  if (assignees.length === 0) {
    return 0;
  }
  const total = assignees.reduce((sum, row) => sum + clampPercent(row.progressPercent), 0);
  return Math.round(total / assignees.length);
}

module.exports = {
  clampPercent,
  statusFromProgress,
  deriveTaskStatus,
  averageProgress,
};
