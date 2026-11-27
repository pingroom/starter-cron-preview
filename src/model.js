import { createHash } from 'node:crypto';

export const TTL = 900;
export const CLOCK_SKEW_MS = 60000;
export const TOKEN = /^[^\s\x00-\x1f\x7f]{1,8192}(?![\s\S])/;
export const ROOM = /^[A-Z0-9]{12}$(?![\s\S])/;
export const isId = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$(?![\s\S])/.test(value);
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const keys = (value, expected) => {
  if (!record(value)) return false;
  const actual = Object.keys(value).sort(), wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
};
const word = (value) => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,39}$(?![\s\S])/.test(value);
const line = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && value.isWellFormed()
  && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) && value.trim() === value;
const canonical = (value) => Array.isArray(value) ? value.map(canonical) : record(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])])) : value;
export const hash = (value) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

export function iso(raw) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$(?![\s\S])/.test(raw)) throw new Error('Expected a UTC timestamp.');
  const time = Date.parse(raw);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== raw.slice(0, 19)) throw new Error('Invalid UTC timestamp.');
  return new Date(time).toISOString();
}

export const LIMITS = Object.freeze({ rules: 8, windowMinutes: 44640, occurrencesPerRule: 256, expressionLength: 240, fieldLength: 96 });
export const POLICY = Object.freeze({ name: 'bounded-utc-cron-preview-v1', bounds: LIMITS,
  clock: 'UTC only; exact whole-minute timestamps from 2000 through 2099; half-open [from,to) window',
  grammar: 'five numeric fields; literal *, integers, ascending inclusive ranges, comma lists; overlapping values form a set',
  fields: 'minute 0..59, hour 0..23, day-of-month 1..31, month 1..12, day-of-week 0..6 (Sunday 0)',
  days: 'literal * defers to the other day field; both * match all days; otherwise use the selected either (OR) or both (AND) rule',
  output: 'count every match in the full window; return only the earliest 256 occurrences per rule with explicit omitted counts',
  selection: 'one named owner selects a documented convention; Unknown withholds analysis',
  excluded: 'steps, names, 7 as Sunday, macros, seconds, years, commands, timezone offsets, DST and scheduler installation or execution' });
export const POLICY_HASH = hash(POLICY);
const CHOICES = Object.freeze(['either', 'both']);
const definitions = Object.freeze([['minute', 0, 59], ['hour', 0, 23], ['dayOfMonth', 1, 31], ['month', 1, 12], ['dayOfWeek', 0, 6]]);
const dense = array => Array.isArray(array) && Array.from({ length: array.length }, (_, i) => Object.hasOwn(array, i)).every(Boolean);
const promptFor = input => `${input.title}\n${input.context}\n${input.scheduleId}: ${input.rules.length} UTC rules; snapshot ${hash(input).slice(0, 12)}.\nWhen both day fields are restricted, use Either (OR) or Both (AND)? Literal * defers to the other day field. Confirm the documented scheduler convention, or Unknown. Expressions and window stay local; review the matching local preview first.`;

export function parseExpression(expression) {
  if (typeof expression !== 'string' || expression.length > LIMITS.expressionLength
    || !/^[0-9*,\-]+(?: [0-9*,\-]+){4}$(?![\s\S])/.test(expression)) throw new Error('Use exactly five single-space-separated numeric cron fields; commands, steps and names are unsupported.');
  return Object.fromEntries(expression.split(' ').map((text, index) => {
    const [name, minimum, maximum] = definitions[index];
    if (text.length > LIMITS.fieldLength) throw new Error('Cron field exceeds 96 characters.');
    const unrestricted = text === '*', values = new Set();
    if (unrestricted) for (let n = minimum; n <= maximum; n++) values.add(n);
    else for (const part of text.split(',')) {
      if (!/^(?:0|[1-9][0-9]*)(?:-(?:0|[1-9][0-9]*))?$(?![\s\S])/.test(part)) throw new Error('Fields require integers or ascending ranges; leading zeros and wildcard lists are unsupported.');
      const [first, last = first] = part.split('-').map(Number);
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < minimum || last > maximum || first > last) throw new Error(`Cron ${name} value or range is outside ${minimum}..${maximum}.`);
      for (let n = first; n <= last; n++) values.add(n);
    }
    return [name, { unrestricted, values: [...values].sort((a, b) => a - b) }];
  }));
}
function minute(raw) {
  if (typeof raw !== 'string' || !/^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00Z$(?![\s\S])/.test(raw)) throw new Error('Window timestamps must be exact UTC minutes in 2000..2099, formatted YYYY-MM-DDTHH:mm:00Z.');
  const value = Date.parse(raw);
  if (!Number.isFinite(value) || new Date(value).toISOString().replace('.000Z', 'Z') !== raw) throw new Error('Invalid calendar date or time in the cron window.');
  return value;
}
export function validateInput(input) {
  if (!keys(input, ['scheduleId', 'title', 'context', 'from', 'to', 'rules']) || !word(input.scheduleId)
    || !line(input.title, 40) || !line(input.context, 80) || !dense(input.rules)
    || input.rules.length < 1 || input.rules.length > LIMITS.rules) throw new Error('Supply schedule metadata, a fixed UTC window, and one to eight cron rules.');
  const from = minute(input.from), to = minute(input.to);
  if (to <= from || to - from > LIMITS.windowMinutes * 60000) throw new Error('Window must be positive and no longer than 31 days; from is included and to is excluded.');
  const ids = new Set(), rules = input.rules.map(rule => {
    if (!keys(rule, ['id', 'expression']) || !word(rule.id) || rule.id.length > 24 || ids.has(rule.id)) throw new Error('Cron rules need unique IDs up to 24 characters and an expression.');
    parseExpression(rule.expression); ids.add(rule.id); return { id: rule.id, expression: rule.expression };
  });
  const result = { scheduleId: input.scheduleId, title: input.title, context: input.context, from: input.from, to: input.to, rules };
  if (Buffer.byteLength(JSON.stringify(result)) > 65536) throw new Error('Cron input exceeds 64 KiB.');
  if (promptFor(result).length > 500) throw new Error('Convention Question exceeds 500 UTF-16 units; shorten metadata.');
  return result;
}
export function validateConfig(config) {
  if (!keys(config, ['participant']) || !keys(config.participant, ['id', 'label']) || !isId(config.participant.id) || !line(config.participant.label, 60)) throw new Error('Config requires an exact schedule owner UUID and label.');
  return structuredClone(config);
}
export const itemsFor = input => { validateInput(input); return [{ id: 'convention' }]; };
export function requestFor(rawInput, config, itemId, attemptId) {
  const input = validateInput(rawInput); validateConfig(config);
  if (itemId !== 'convention' || !isId(attemptId)) throw new Error('Invalid convention selection or attempt.');
  const key = `cron-${attemptId}`;
  return { prompt: promptFor(input), context: `To ${config.participant.id}`,
    options: [{ value: 'either', label: 'Either (OR)', style: 'default' }, { value: 'both', label: 'Both (AND)', style: 'default' }, { value: 'unknown', label: 'Unknown', style: 'default' }],
    responder_scope: 'direct', target_user_id: config.participant.id, ttl: TTL, correlation_id: key,
    data: { input_hash: hash(input), rules_hash: hash(input.rules), policy_hash: POLICY_HASH, item_id: itemId, attempt_id: attemptId }, idempotencyKey: key };
}
export function previewInput(rawInput, config) {
  const input = validateInput(rawInput), request = requestFor(input, config, 'convention', '01990000-0000-7000-8000-000000000001');
  const { correlation_id, idempotencyKey, data, ...question } = request;
  return { source: input, sourceHash: hash(input), policy: POLICY, policyHash: POLICY_HASH, question,
    parsedRules: input.rules.map(rule => ({ ...rule, fields: parseExpression(rule.expression) })),
    note: 'Review expressions, the fixed UTC window and the documented convention locally. Only metadata, a snapshot reference, hashes and the convention question are sent.' };
}
export function analyzeSchedule(rawInput, combination) {
  const input = validateInput(rawInput);
  if (!CHOICES.includes(combination)) throw new Error('Choose either or both before previewing occurrences.');
  const from = minute(input.from), to = minute(input.to), windowMinutes = (to - from) / 60000;
  const compiled = input.rules.map(rule => {
    const fields = parseExpression(rule.expression);
    return { rule, fields, sets: Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, new Set(field.values)])), matchCount: 0, occurrences: [] };
  });
  for (let timestamp = from; timestamp < to; timestamp += 60000) {
    const date = new Date(timestamp), values = [date.getUTCMinutes(), date.getUTCHours(), date.getUTCDate(), date.getUTCMonth() + 1, date.getUTCDay()];
    for (const entry of compiled) {
      const s = entry.sets;
      if (!s.minute.has(values[0]) || !s.hour.has(values[1]) || !s.month.has(values[3])) continue;
      const dom = s.dayOfMonth.has(values[2]), dow = s.dayOfWeek.has(values[4]);
      const dayMatches = entry.fields.dayOfMonth.unrestricted ? dow : entry.fields.dayOfWeek.unrestricted ? dom
        : combination === 'either' ? dom || dow : dom && dow;
      if (!dayMatches) continue;
      entry.matchCount++;
      if (entry.occurrences.length < LIMITS.occurrencesPerRule) entry.occurrences.push(date.toISOString().replace('.000Z', 'Z'));
    }
  }
  const rules = compiled.map(({ rule, fields, matchCount, occurrences }) => ({ ...rule,
    dayFields: { dayOfMonthUnrestricted: fields.dayOfMonth.unrestricted, dayOfWeekUnrestricted: fields.dayOfWeek.unrestricted },
    matchCount, returnedCount: occurrences.length, omittedCount: matchCount - occurrences.length, truncated: matchCount > occurrences.length, occurrences }));
  return { combination, window: { from: input.from, to: input.to, minutes: windowMinutes, bounds: '[from,to)', coverage: 'complete' }, rules,
    totalMatched: rules.reduce((total, rule) => total + rule.matchCount, 0), truncatedRuleCount: rules.filter(rule => rule.truncated).length,
    sourceHash: hash(input), rulesHash: hash(input.rules), policyHash: POLICY_HASH, schedulerChanged: false, commandsExecuted: false };
}
export function cronPlan(rawInput, choice) {
  const input = validateInput(rawInput);
  if (choice !== null && choice !== 'unknown' && !CHOICES.includes(choice)) throw new Error('Supply either, both, Unknown or a missing selection.');
  return { status: choice === null ? 'incomplete' : choice === 'unknown' ? 'unknown' : 'complete', analysis: choice === null || choice === 'unknown' ? null : analyzeSchedule(input, choice) };
}

export function validateState(state, rawInput) {
  const input = validateInput(rawInput);
  if (!keys(state, ['version', 'inputHash', 'config', 'room', 'credentialHash', 'startedAt', 'attempts']) || state.version !== 1
    || state.inputHash !== hash(input) || typeof state.room !== 'string' || !ROOM.test(state.room)
    || typeof state.credentialHash !== 'string' || !/^[0-9a-f]{64}$(?![\s\S])/.test(state.credentialHash)
    || !Array.isArray(state.attempts) || state.attempts.length > itemsFor(input).length || iso(state.startedAt) !== state.startedAt) throw new Error('Invalid state or changed cron input. Restore the original input and configuration.');
  validateConfig(state.config);
  const items = itemsFor(input), ids = new Set(), questionIds = new Set(); let previous = state.startedAt, askerId;
  for (const [index, attempt] of state.attempts.entries()) {
    if (!keys(attempt, ['id', 'itemId', 'createdAt', 'request', 'questionId', 'status', 'observation']) || !isId(attempt.id) || ids.has(attempt.id)
      || attempt.itemId !== items[index].id || iso(attempt.createdAt) !== attempt.createdAt || attempt.createdAt < previous
      || hash(attempt.request) !== hash(requestFor(input, state.config, attempt.itemId, attempt.id))
      || !['creating', 'pending', 'answered', 'expired', 'cancelled', 'invalid_answer'].includes(attempt.status)) throw new Error('Invalid saved cron selection or order.');
    ids.add(attempt.id); previous = attempt.createdAt;
    if (attempt.status === 'creating') {
      if (attempt.questionId !== null || attempt.observation !== null) throw new Error('Invalid uncertain creation state.');
    } else {
      if (!isId(attempt.questionId) || questionIds.has(attempt.questionId)) throw new Error('Invalid or repeated Question ID.');
      questionIds.add(attempt.questionId); validateObservation(attempt.observation, attempt.status, attempt.request);
      if (attempt.observation.checkedAt < attempt.createdAt) throw new Error('Observation predates its saved creation intent.');
      previous = attempt.observation.checkedAt;
      if (Date.parse(attempt.observation.createdAt) < Date.parse(attempt.createdAt) - CLOCK_SKEW_MS) throw new Error('Question predates its saved creation intent.');
      if (askerId !== undefined && attempt.observation.askerId !== askerId) throw new Error('Questions belong to different asking registrations.');
      askerId = attempt.observation.askerId;
    }
    if (['creating', 'pending'].includes(attempt.status) && index !== state.attempts.length - 1) throw new Error('Only the last confirmation may have an active Question.');
  }
  return state;
}




export function report(state, rawInput) {
  const input = validateInput(rawInput); validateState(state, input);
  const attempt = state.attempts[0], answer = attempt?.observation?.answer;
  const answers = [{ itemId: 'convention', status: attempt?.status === 'creating' ? 'create_unknown' : attempt?.status ?? 'unasked',
    choice: answer?.value ?? null, label: answer?.label ?? null, questionId: attempt?.questionId ?? null, attemptId: attempt?.id ?? null,
    responderId: answer?.responderId ?? null, answeredAt: answer?.answeredAt ?? null, askerId: attempt?.observation?.askerId ?? null, observedAt: attempt?.observation?.checkedAt ?? null }];
  const calculation = cronPlan(input, answers[0].choice);
  const status = ['create_unknown', 'pending'].includes(answers[0].status) ? answers[0].status : answers[0].status === 'unasked' ? 'ready' : calculation.status;
  return { version: 1, scheduleId: input.scheduleId, sourceHash: hash(input), source: input, policy: POLICY, policyHash: POLICY_HASH,
    participant: state.config.participant, room: state.room, configHash: hash(state.config), answers, ...calculation, status };
}

function validateObservation(observation, status, request) {
  if (!keys(observation, ['createdAt', 'expiresAt', 'checkedAt', 'askerId', 'resolvedAt', 'answer']) || !isId(observation.askerId)) throw new Error('Invalid saved observation.');
  for (const key of ['createdAt', 'expiresAt', 'checkedAt']) if (iso(observation[key]) !== observation[key]) throw new Error('Invalid saved timestamp.');
  const duration = Date.parse(observation.expiresAt) - Date.parse(observation.createdAt);
  if (duration < TTL * 1000 - 1000 || duration > TTL * 1000 + 1000) throw new Error('Question lifetime differs from the saved request.');
  const latest = Date.parse(observation.checkedAt) + CLOCK_SKEW_MS;
  if (Date.parse(observation.createdAt) > latest) throw new Error('Question creation is implausibly in the future. Check the local clock.');
  if (status === 'pending') {
    if (observation.resolvedAt !== null) throw new Error('Pending Question has a resolution timestamp.');
  } else if (iso(observation.resolvedAt) !== observation.resolvedAt || observation.resolvedAt < observation.createdAt
    || Date.parse(observation.resolvedAt) > latest
    || (status === 'expired' ? observation.resolvedAt < observation.expiresAt : observation.resolvedAt > observation.expiresAt)) throw new Error('Invalid Question resolution time.');
  if (status === 'answered') {
    const answer = observation.answer;
    if (!keys(answer, ['value', 'label', 'responderId', 'answeredAt']) || answer.responderId !== request.target_user_id
      || !request.options.some((option) => option.value === answer.value && option.label === answer.label)
      || iso(answer.answeredAt) !== answer.answeredAt || answer.answeredAt !== observation.resolvedAt
      || answer.answeredAt < observation.createdAt || answer.answeredAt > observation.expiresAt) throw new Error('Invalid saved cron selection evidence.');
  } else if (observation.answer !== null) throw new Error('Unanswered cron selections must not contain cron selection evidence.');
}

export function observeQuestion(q, request, questionId, room, checkedAt) {
  if (!isId(questionId) || q?.id !== questionId || q.kind !== 'question' || (q.is_handoff !== undefined && q.is_handoff !== false)
    || q.asker?.type !== 'agent' || !isId(q.asker?.id) || q.prompt !== request.prompt || q.context !== request.context
    || q.responder_scope !== 'direct' || q.target_user_id !== request.target_user_id || q.resolution_policy !== 'first'
    || (q.results !== undefined && q.results !== null) || q.text_input !== null || q.correlation_id !== request.correlation_id || q.reply_to !== null || hash(q.data) !== hash(request.data)
    || (q.room_code ?? q.room?.code) !== room || q.room_code !== undefined && q.room_code !== room
    || q.room !== undefined && q.room?.code !== room || !['pending', 'answered', 'expired', 'cancelled'].includes(q.state)
    || !Array.isArray(q.options) || q.options.length !== request.options.length
    || Array.from(q.options).some((option, index) => option?.value !== request.options[index].value || option?.label !== request.options[index].label
      || (option?.primary !== undefined && option.primary !== false) || (option?.destructive !== undefined && option.destructive !== false))) throw new Error('Question does not match the saved configuration, room, or reviewer.');
  const observation = { createdAt: iso(q.created_at), expiresAt: iso(q.expires_at), checkedAt: iso(checkedAt), askerId: q.asker.id,
    resolvedAt: q.resolved_at === null ? null : iso(q.resolved_at), answer: null };
  let status = q.state === 'answered' ? 'invalid_answer' : q.state;
  if (q.state !== 'answered' && q.answer !== null) throw new Error('Unresolved Question includes an unexpected answer.');
  if (q.state === 'answered') {
    const answer = q.answer;
    try {
      if (!answer || answer.text !== null || answer.responder?.id !== request.target_user_id
        || !request.options.some((option) => option.value === answer.value && option.label === answer.label)) throw new Error('Invalid answer.');
      observation.answer = { value: answer.value, label: answer.label, responderId: answer.responder.id, answeredAt: iso(answer.answered_at) };
      validateObservation(observation, 'answered', request); status = 'answered';
    } catch { observation.answer = null; }
  }
  validateObservation(observation, status, request);
  return { status, observation };
}

export function assertParticipantRoom(rooms, room, participantId) {
  if (!Array.isArray(rooms) || rooms.length > 1000) throw new Error('Invalid room inventory.');
  const matches = rooms.filter((item) => item?.invite_code === room), selected = matches[0];
  if (matches.length !== 1 || selected.type !== 'standard' || selected.is_public !== false || !Array.isArray(selected.members)
    || selected.members.length > 1000 || !selected.members.some((member) => member?.user_id === participantId)) throw new Error('Use a granted standard private room containing the named participant.');
}
