export class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const reject = (status, code, message) => { throw new AppError(status, code, message); };

export function object(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) reject(400, 'INVALID_INPUT', '입력 형식을 확인해 주세요.');
  if (Object.keys(input).some(key => !allowed.includes(key))) reject(400, 'UNKNOWN_FIELD', '지원하지 않는 입력 항목이 있어요.');
}

export function text(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f\u007f]/u.test(value)) {
    reject(400, 'INVALID_INPUT', `${label}은(는) 1~${max}자로 입력해 주세요.`);
  }
  return value.trim();
}

export function calendarDate(value) {
  if (value === '' || value === undefined || value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) reject(400, 'INVALID_DATE', '날짜는 YYYY-MM-DD로 입력해 주세요.');
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) reject(400, 'INVALID_DATE', '존재하는 달력 날짜를 입력해 주세요.');
  return value;
}

export function version(value) {
  if (!Number.isSafeInteger(value) || value < 1) reject(400, 'INVALID_VERSION', '최신 버전 정보가 필요해요.');
  return value;
}

export function tripInput(input, editing = false) {
  object(input, ['name', 'destination', 'startDate', 'endDate', ...(editing ? ['version'] : [])]);
  const startDate = calendarDate(input.startDate);
  const endDate = calendarDate(input.endDate);
  if (Boolean(startDate) !== Boolean(endDate)) reject(400, 'PAIRED_DATES', '시작일과 종료일을 함께 입력해 주세요.');
  if (startDate && endDate < startDate) reject(400, 'REVERSED_DATES', '종료일은 시작일보다 빠를 수 없어요.');
  return {name: text(input.name, '여행 이름', 60), destination: text(input.destination, '국가·도시', 60), startDate, endDate,
    ...(editing ? {version: version(input.version)} : {})};
}

export function taskInput(input, editing = false) {
  object(input, ['name', 'status', 'dueDate', 'assigneeId', 'scope', ...(editing ? ['version'] : [])]);
  const status = input.status ?? 'todo';
  const scope = input.scope ?? 'shared';
  if (!['todo', 'progress', 'done', 'na'].includes(status)) reject(400, 'INVALID_STATUS', '준비 상태를 확인해 주세요.');
  if (!['shared', 'private'].includes(scope)) reject(400, 'INVALID_SCOPE', '공유 범위를 확인해 주세요.');
  const assigneeId = input.assigneeId === '' || input.assigneeId == null ? null : input.assigneeId;
  if (assigneeId !== null && (typeof assigneeId !== 'string' || assigneeId.length > 64)) reject(400, 'INVALID_ASSIGNEE', '여행 참여자를 선택해 주세요.');
  return {name: text(input.name, '준비할 일', 100), status, scope, dueDate: calendarDate(input.dueDate), assigneeId,
    ...(editing ? {version: version(input.version)} : {})};
}

export function completion(tasks) {
  const needed = tasks.filter(task => task.status !== 'na');
  const done = needed.filter(task => task.status === 'done').length;
  return {done, total: needed.length, percent: needed.length ? Math.round(done / needed.length * 100) : 0};
}
