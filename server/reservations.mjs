import {randomUUID} from 'node:crypto';
import {object, text, calendarDate, version, reject} from './domain.mjs';
import {createAttachmentRoutes} from './attachments.mjs';

export function reservationInput(input, editing = false) {
  object(input, ['title','type','bookingStatus','paymentStatus','provider','confirmationNumber','startLocal','startZone','endLocal','endZone','amount','currency', ...(editing ? ['version'] : [])]);
  const type = input.type;
  const bookingStatus = input.bookingStatus ?? 'pending';
  const paymentStatus = input.paymentStatus ?? 'unpaid';
  if (!['flight','stay','transport','tour','other'].includes(type)) reject(400, 'INVALID_TYPE', '예약 종류를 선택해 주세요.');
  if (!['pending','confirmed','cancelled'].includes(bookingStatus)) reject(400, 'INVALID_BOOKING_STATUS', '예약 상태를 확인해 주세요.');
  if (!['unpaid','paid','on-arrival','refunded'].includes(paymentStatus)) reject(400, 'INVALID_PAYMENT_STATUS', '결제 상태를 확인해 주세요.');
  const optional = (key, max) => input[key] == null || input[key] === '' ? null : text(input[key], key === 'provider' ? '예약처' : '예약번호', max);
  const result = {title:text(input.title, '예약 이름', 100), type, bookingStatus, paymentStatus,
    provider:optional('provider',100), confirmationNumber:optional('confirmationNumber',100)};
  for (const end of ['start','end']) {
    const local = input[end + 'Local'] == null || input[end + 'Local'] === '' ? null : input[end + 'Local'];
    const zone = input[end + 'Zone'] == null || input[end + 'Zone'] === '' ? null : input[end + 'Zone'];
    if ((local !== null) !== (zone !== null)) reject(400, 'PAIRED_TIME', '현지 날짜·시각과 IANA 타임존을 함께 입력해 주세요.');
    if (local !== null) {
      if (typeof local !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(local)) reject(400, 'INVALID_LOCAL_TIME', '현지 시각은 YYYY-MM-DDTHH:mm으로 입력해 주세요.');
      calendarDate(local.slice(0,10));
      if (typeof zone !== 'string' || zone.length > 100 || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)*$/.test(zone)) reject(400, 'INVALID_ZONE', 'Asia/Seoul 같은 IANA 타임존을 입력해 주세요.');
      try { new Intl.DateTimeFormat('en', {timeZone:zone}); }
      catch { reject(400, 'INVALID_ZONE', '알려진 IANA 타임존을 입력해 주세요.'); }
    }
    result[end + 'Local'] = local;
    result[end + 'Zone'] = zone;
  }
  const amount = input.amount == null || input.amount === '' ? null : input.amount;
  const currency = input.currency == null || input.currency === '' ? null : input.currency;
  if (Boolean(amount !== null) !== Boolean(currency !== null)) reject(400, 'PAIRED_AMOUNT', '금액과 원 통화를 함께 입력해 주세요.');
  if (amount !== null && (typeof amount !== 'string' || amount.length > 60 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(amount))) reject(400, 'INVALID_AMOUNT', '금액은 음수가 아닌 십진수 문자열로 입력해 주세요.');
  if (currency !== null && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))) reject(400, 'INVALID_CURRENCY', '통화는 KRW, USD 같은 대문자 3자로 입력해 주세요.');
  return {...result, amount, currency, ...(editing ? {version:version(input.version)} : {})};
}

const reservationSelect = `SELECT r.*,(SELECT count(*) FROM attachments a WHERE a.reservationId=r.id AND a.deleted=0) AS fileCount FROM reservations r`;

export function createReservationRoutes(db, helpers) {
  const {json, readBody, membership, notFound, conflict, mutation} = helpers;
  const reservation = (tripId, id, actorId, mode='read') => {
    membership(db, tripId, actorId, mode);
    const row = db.prepare(reservationSelect + ' WHERE r.tripId=? AND r.id=?').get(tripId, id);
    if (!row) notFound();
    return row;
  };
  const attachments = createAttachmentRoutes(db, {...helpers, reservation});
  return async (request, response, path, actorId) => {
    const match = /^\/api\/trips\/([a-zA-Z0-9-]+)\/reservations(?:\/([a-zA-Z0-9-]+)(\/attachments(?:\/([a-zA-Z0-9-]+)(\/content)?)?)?)?$/.exec(path);
    if (!match) notFound();
    const [, tripId, reservationId, attachmentPath, attachmentId, contentPath] = match;
    if (attachmentPath) return attachments(request, response, path, actorId, {tripId, reservationId, attachmentId, contentPath});
    const method = request.method;
    if (method === 'GET') {
      membership(db, tripId, actorId);
      return json(response, 200, reservationId ? {reservation:reservation(tripId, reservationId, actorId)} :
        {reservations:db.prepare(reservationSelect + ' WHERE r.tripId=? ORDER BY r.createdAt,r.id').all(tripId)});
    }
    if (!(method === 'POST' && !reservationId || method === 'PUT' && reservationId)) notFound();
    // Reject unauthorized requests before reading even small JSON bodies.
    const authorize = () => reservationId ? reservation(tripId,reservationId,actorId,'write') : membership(db,tripId,actorId,'write');
    authorize();
    const body = await readBody(request);
    const input = reservationInput(body, Boolean(reservationId));
    const result = mutation(db, request, actorId, path, body, authorize, () => {
      const id = reservationId || randomUUID();
      const keys = Object.keys(input).filter(key => key !== 'version');
      if (reservationId) {
        const changed = db.prepare(`UPDATE reservations SET ${keys.map(key => key + '=?').join(',')},version=version+1 WHERE id=? AND tripId=? AND version=?`).run(...keys.map(key => input[key]),id,tripId,input.version);
        if (!changed.changes) conflict();
      } else {
        db.prepare(`INSERT INTO reservations (id,tripId,${keys.join(',')},createdAt) VALUES (${Array(keys.length+3).fill('?').join(',')})`).run(id,tripId,...keys.map(key => input[key]),Date.now());
      }
      return {status:reservationId ? 200 : 201, body:{reservation:reservation(tripId,id,actorId)}, resourceType:'reservation', resourceId:id};
    });
    return json(response,result.status,result.body,result.replay ? {'Idempotency-Replayed':'true'} : {});
  };
}
