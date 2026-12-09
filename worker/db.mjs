// The only module that contains SQL. Portable SQL, ISO 8601 UTC text times, random text ids.
export const STATUSES = { new: '未处理', contacted: '已联系', interviewing: '面试中', joined: '已加入', left: '已退出', rejected: '不合适', no_response: '无回应' };
export const RESUME_TOTAL_LIMIT = 8 * 1024 ** 3;
export const RESUME_DAILY_LIMIT = 200;
export const PAGE_SIZE = 50;

const BEIJING_OFFSET = 8 * 60 * 60 * 1000;
export function beijingDayStart(now) {
  const shifted = new Date(now.getTime() + BEIJING_OFFSET);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - BEIJING_OFFSET);
}

const all = async (statement) => (await statement.all()).results;

export async function resumeQuotaAvailable(db, size, now, limits = {}) {
  const row = await db.prepare('SELECT COALESCE(SUM(resume_size), 0) AS bytes, COALESCE(SUM(CASE WHEN submitted_at >= ? THEN 1 ELSE 0 END), 0) AS today FROM applications WHERE resume_key IS NOT NULL')
    .bind(beijingDayStart(now).toISOString()).first();
  return row.bytes + size <= (limits.total ?? RESUME_TOTAL_LIMIT) && row.today < (limits.daily ?? RESUME_DAILY_LIMIT);
}

export async function insertApplication(db, record) {
  await db.batch([
    db.prepare('INSERT INTO applications (id, submitted_at, name, contact, applicant_status, project, time, work, why, terms_version, resume_name, resume_size, resume_key, status, notified_at, real_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)')
      .bind(record.id, record.submittedAt, record.name, record.contact, record.applicantStatus, record.project, record.time, record.work, record.why, record.termsVersion, record.resumeName, record.resumeSize, record.resumeKey, 'new', record.name),
    ...record.roles.map((role) => db.prepare('INSERT INTO application_roles (application_id, role) VALUES (?, ?)').bind(record.id, role)),
  ]);
}

export const markNotified = (db, id, now) => db.prepare('UPDATE applications SET notified_at = ? WHERE id = ?').bind(now.toISOString(), id).run();

export const deleteApplication = (db, id) => db.batch([
  db.prepare('DELETE FROM notes WHERE application_id = ?').bind(id),
  db.prepare('DELETE FROM status_events WHERE application_id = ?').bind(id),
  db.prepare('DELETE FROM application_roles WHERE application_id = ?').bind(id),
  db.prepare('DELETE FROM applications WHERE id = ?').bind(id),
]);

function filterClause({ project, status, role, from, to, q }) {
  const where = [];
  const values = [];
  if (project) { where.push('project = ?'); values.push(project); }
  if (status) { where.push('status = ?'); values.push(status); }
  if (from) { where.push('submitted_at >= ?'); values.push(from); }
  if (to) { where.push('submitted_at < ?'); values.push(to); }
  // Substring match on the current values only: the admin's name, the applicant's own name, the contact; the user's % and _ are literal.
  if (q) { const pattern = `%${q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`; where.push("(LOWER(real_name) LIKE ? ESCAPE '\\' OR LOWER(name) LIKE ? ESCAPE '\\' OR LOWER(contact) LIKE ? ESCAPE '\\')"); values.push(pattern, pattern, pattern); }
  if (role) { where.push('EXISTS (SELECT 1 FROM application_roles WHERE application_roles.application_id = applications.id AND application_roles.role = ?)'); values.push(role); }
  return { sql: where.length ? ` WHERE ${where.join(' AND ')}` : '', values };
}

async function rolesFor(db, ids) {
  const roles = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return roles;
  const rows = await all(db.prepare(`SELECT application_id, role FROM application_roles WHERE application_id IN (${ids.map(() => '?').join(', ')})`).bind(...ids));
  for (const row of rows) roles.get(row.application_id).push(row.role);
  return roles;
}

export async function listApplications(db, filters, page = 1) {
  const { sql, values } = filterClause(filters);
  const { total } = await db.prepare(`SELECT COUNT(*) AS total FROM applications${sql}`).bind(...values).first();
  const items = await all(db.prepare(`SELECT id, submitted_at, name, real_name, project, status, notified_at, resume_key FROM applications${sql} ORDER BY submitted_at DESC, id LIMIT ? OFFSET ?`).bind(...values, PAGE_SIZE, (page - 1) * PAGE_SIZE));
  const roles = await rolesFor(db, items.map((item) => item.id));
  return { total, items: items.map((item) => ({ ...item, roles: roles.get(item.id) })) };
}

export async function getApplication(db, id) {
  const application = await db.prepare('SELECT * FROM applications WHERE id = ?').bind(id).first();
  if (!application) return null;
  const [roles, events, notes, others] = await Promise.all([
    rolesFor(db, [id]),
    all(db.prepare('SELECT status, created_at FROM status_events WHERE application_id = ? ORDER BY created_at, id').bind(id)),
    all(db.prepare('SELECT id, body, created_at FROM notes WHERE application_id = ? AND deleted_at IS NULL ORDER BY created_at, id').bind(id)),
    all(db.prepare('SELECT id, submitted_at, project, status FROM applications WHERE contact = ? AND id <> ? ORDER BY submitted_at DESC').bind(application.contact, id)),
  ]);
  return { ...application, roles: roles.get(id), events, notes, others };
}

export const setStatus = (db, id, status, now, userId) => db.batch([
  db.prepare('UPDATE applications SET status = ? WHERE id = ?').bind(status, id),
  db.prepare('INSERT INTO status_events (id, application_id, status, created_at, created_by) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), id, status, now.toISOString(), userId),
]);

export const addNote = (db, id, body, now, userId) => db.prepare('INSERT INTO notes (id, application_id, body, created_at, created_by) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), id, body, now.toISOString(), userId).run();

// Hides the note and keeps its row. Returns false when the application has no such visible note.
export async function deleteNote(db, applicationId, noteId, now, userId) {
  const note = await db.prepare('SELECT id FROM notes WHERE id = ? AND application_id = ? AND deleted_at IS NULL').bind(noteId, applicationId).first();
  if (!note) return false;
  await db.prepare('UPDATE notes SET deleted_at = ?, deleted_by = ? WHERE id = ?').bind(now.toISOString(), userId, noteId).run();
  return true;
}

// Applicant details the admin may correct. Only the submitted and the latest value are kept:
// original_<column> holds the submitted value while the current one differs from it, and is NULL otherwise.
export const CORRECTABLE = ['name', 'contact', 'applicant_status', 'time'];
export async function correctField(db, application, column, value, now, userId) {
  if (!CORRECTABLE.includes(column)) throw new Error('not_correctable');
  const submitted = application[`original_${column}`] ?? application[column];
  await db.prepare(`UPDATE applications SET ${column} = ?, original_${column} = ?, edited_at = ?, edited_by = ? WHERE id = ?`)
    .bind(value, value === submitted ? null : submitted, now.toISOString(), userId, application.id).run();
}

// Columns only the admin maintains; no submitted value is kept for them. Empty clears the joined ones.
export const ADMIN_OWNED = ['joined_project', 'joined_role', 'real_name'];
export async function setAdminField(db, id, column, value) {
  if (!ADMIN_OWNED.includes(column)) throw new Error('not_admin_column');
  await db.prepare(`UPDATE applications SET ${column} = ? WHERE id = ?`).bind(value || null, id).run();
}

export async function statsRows(db, { from, to }) {
  const { sql, values } = filterClause({ from, to });
  const scoped = `SELECT id FROM applications${sql}`;
  const [applications, roles, events] = await Promise.all([
    all(db.prepare(`SELECT id, submitted_at, project, status FROM applications${sql}`).bind(...values)),
    all(db.prepare(`SELECT application_id, role FROM application_roles WHERE application_id IN (${scoped})`).bind(...values)),
    all(db.prepare(`SELECT application_id, status, MIN(created_at) AS first_at FROM status_events WHERE application_id IN (${scoped}) GROUP BY application_id, status`).bind(...values)),
  ]);
  return { applications, roles, events };
}

// Accounts: a user has one or more identities (login methods) and sessions.
export async function upsertIdentity(db, { provider, subject, email, now }) {
  const created = now.toISOString();
  const identity = await db.prepare('SELECT user_id FROM identities WHERE provider = ? AND subject = ?').bind(provider, subject).first();
  if (identity) {
    await db.prepare('UPDATE users SET email = ? WHERE id = ?').bind(email, identity.user_id).run();
    return identity.user_id;
  }
  let user = await db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    user = { id: crypto.randomUUID() };
    await db.prepare('INSERT INTO users (id, email, role, created_at) VALUES (?, ?, ?, ?)').bind(user.id, email, 'owner', created).run();
  }
  await db.prepare('INSERT INTO identities (id, user_id, provider, subject, created_at) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), user.id, provider, subject, created).run();
  return user.id;
}

export const createSession = (db, { tokenHash, userId, now, expires }) => db.batch([
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now.toISOString()),
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(tokenHash, userId, now.toISOString(), expires.toISOString()),
]);

export const getSession = (db, tokenHash, now) => db.prepare('SELECT users.id AS user_id, users.email AS email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?').bind(tokenHash, now.toISOString()).first();

export const deleteSession = (db, tokenHash) => db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
