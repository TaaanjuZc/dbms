import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import session from 'express-session';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import archiver from 'archiver';
import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const MAX_FILE_SIZE = Number(process.env.MAX_FILE_SIZE || 100 * 1024 * 1024);
const FREE_DOWNLOAD_LIMIT = 2;
const STORAGE_BUCKET = 'notes';

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured.');
}
if (!process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be configured.');
}

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const app = express();
const allowedOrigins = (process.env.FRONTEND_ORIGIN || 'http://localhost:5173,http://localhost:4173')
  .split(',').map(origin => origin.trim()).filter(Boolean);

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 7 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
  },
}));

const fileUpload = multer({
  dest: os.tmpdir(),
  limits: { fileSize: MAX_FILE_SIZE },
});

const id = value => typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null;
const bodyValue = (req, key) => req.body?.[key] ?? '';
const publicUser = user => user && ({
  id: user.id,
  username: user.username,
  email: user.email,
  avatar_color: user.avatar_color,
  role: user.role,
  is_active: user.is_active,
  created_at: user.created_at,
});
const jsonError = (res, message, status = 400) => res.status(status).json({ success: false, error: message });
const ok = (res, data = {}) => res.json({ success: true, ...data });
const route = handler => (req, res, next) => Promise.resolve(handler(req, res, next))
  .catch(next)
  .finally(() => req.file?.path && fs.rm(req.file.path, { force: true })
    .catch(error => console.error('Failed to remove temporary upload:', error)));

async function dataOf(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

function requireAuth(req, res) {
  if (!req.session.user) {
    jsonError(res, 'Authentication required.', 401);
    return null;
  }
  return req.session.user;
}

async function findById(table, value) {
  if (!value) return null;
  return dataOf(supabase.from(table).select('*').eq('id', value).maybeSingle());
}

async function decorateNotes(notes) {
  if (!notes.length) return [];
  const userIds = [...new Set(notes.map(note => note.uploader_id))];
  const courseIds = [...new Set(notes.map(note => note.course_id))];
  const [users, courses] = await Promise.all([
    dataOf(supabase.from('users').select('id,username').in('id', userIds)),
    dataOf(supabase.from('courses').select('id,name,code,department_id').in('id', courseIds)),
  ]);
  const departmentIds = [...new Set(courses.map(course => course.department_id))];
  const departments = departmentIds.length
    ? await dataOf(supabase.from('departments').select('id,name,code').in('id', departmentIds))
    : [];
  const userById = new Map(users.map(user => [user.id, user]));
  const courseById = new Map(courses.map(course => [course.id, course]));
  const departmentById = new Map(departments.map(department => [department.id, department]));

  return notes.map(note => {
    const user = userById.get(note.uploader_id);
    const course = courseById.get(note.course_id);
    const department = course && departmentById.get(course.department_id);
    return {
      id: note.id,
      title: note.title,
      faculty_name: note.faculty_name,
      note_semester: note.semester,
      file_name: note.file_name,
      file_size: note.file_size,
      file_type: note.file_type,
      file_ext: note.file_ext,
      remarks: note.remarks,
      download_count: note.download_count,
      uploaded_at: note.uploaded_at,
      uploader_name: user?.username || '',
      uploader_id: note.uploader_id,
      course_name: course?.name || '',
      course_code: course?.code || '',
      course_id: note.course_id,
      dept_name: department?.name || '',
      dept_code: department?.code || '',
      dept_id: department?.id || '',
    };
  });
}

async function getStorageStream(filePath) {
  const { data, error } = await supabase.storage.from(STORAGE_BUCKET).createSignedUrl(filePath, 3600);
  if (error) throw error;
  const response = await fetch(data.signedUrl);
  if (!response.ok || !response.body) {
    throw new Error(`Could not download stored file (HTTP ${response.status}).`);
  }
  return Readable.fromWeb(response.body);
}

async function logDownload(note, user, req) {
  await dataOf(supabase.from('downloads').insert({
    id: crypto.randomUUID(),
    user_id: user?.id || null,
    note_id: note.id,
    ip_address: req.ip,
  }));
  await dataOf(supabase.rpc('increment_note_downloads', { note_id: note.id }));
}

function sendZip(res, filename, entries, rootText = '') {
  res.attachment(filename);
  res.type('zip');
  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.on('error', error => res.destroy(error));
  archive.pipe(res);
  for (const entry of entries) archive.append(entry.data, { name: entry.name });
  if (rootText) archive.append(rootText, { name: 'README.txt' });
  return archive.finalize();
}

app.get('/api/auth.php', route(async (req, res) => {
  const action = req.query.action;
  if (action === 'me') {
    if (!req.session.user) return ok(res, { user: null });
    const user = await dataOf(supabase.from('users').select('id,username,email,avatar_color,role,is_active,created_at')
      .eq('id', req.session.user.id).maybeSingle());
    if (!user || !user.is_active) {
      req.session.destroy(() => {});
      return ok(res, { user: null });
    }
    return ok(res, { user: publicUser(user) });
  }
  if (action === 'logout') {
    return req.session.destroy(error => {
      if (error) return jsonError(res, 'Could not log out.', 500);
      return ok(res, { message: 'Logged out.' });
    });
  }
  return jsonError(res, 'Unknown action.');
}));

app.post('/api/auth.php', route(async (req, res) => {
  const action = req.query.action;
  if (action === 'register') {
    const username = bodyValue(req, 'username').trim();
    const email = bodyValue(req, 'email').trim().toLowerCase();
    const password = bodyValue(req, 'password');
    if (username.length < 3) return jsonError(res, 'Username must be at least 3 characters.');
    if (!/^\S+@\S+\.\S+$/.test(email)) return jsonError(res, 'Invalid email address.');
    if (password.length < 6) return jsonError(res, 'Password must be at least 6 characters.');
    const [existingEmail, existingUsername] = await Promise.all([
      dataOf(supabase.from('users').select('id').eq('email', email).maybeSingle()),
      dataOf(supabase.from('users').select('id').eq('username', username).maybeSingle()),
    ]);
    if (existingEmail || existingUsername) return jsonError(res, 'Email or username already taken.', 409);

    const colors = ['#C9A84C', '#7B9EA6', '#A67B9E', '#9EA67B', '#E07B54'];
    const user = await dataOf(supabase.from('users').insert({
      id: crypto.randomUUID(),
      username,
      email,
      password_hash: await bcrypt.hash(password, 12),
      avatar_color: colors[Math.floor(Math.random() * colors.length)],
      role: 'student',
    }).select('id,username,email,avatar_color,role,is_active,created_at').single());
    req.session.user = publicUser(user);
    return ok(res, { user: publicUser(user), message: 'Account created successfully.' });
  }

  if (action === 'login') {
    const email = bodyValue(req, 'email').trim().toLowerCase();
    const password = bodyValue(req, 'password');
    if (!email || !password) return jsonError(res, 'Email and password are required.');
    const user = await dataOf(supabase.from('users').select('*').eq('email', email).maybeSingle());
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return jsonError(res, 'Invalid email or password.', 401);
    }
    if (!user.is_active) return jsonError(res, 'Account has been deactivated.', 403);
    req.session.user = publicUser(user);
    return ok(res, { user: publicUser(user), message: 'Logged in successfully.' });
  }
  return jsonError(res, 'Unknown action.');
}));

app.get('/api/courses.php', route(async (req, res) => {
  const action = req.query.action || 'departments';
  if (action === 'departments') {
    const departments = await dataOf(supabase.from('departments').select('id,name,code,icon').order('name'));
    const result = await Promise.all(departments.map(async department => {
      const courses = await dataOf(supabase.from('courses').select('id').eq('department_id', department.id));
      const courseIds = courses.map(course => course.id);
      let noteCount = 0;
      if (courseIds.length) {
        const { count, error } = await supabase.from('notes').select('id', { count: 'exact', head: true })
          .eq('is_approved', true).in('course_id', courseIds);
        if (error) throw error;
        noteCount = count || 0;
      }
      return { ...department, course_count: courses.length, note_count: noteCount };
    }));
    return ok(res, { departments: result });
  }
  if (action === 'courses') {
    const departmentId = id(req.query.dept_id);
    if (!departmentId) return jsonError(res, 'dept_id is required.');
    const courses = await dataOf(supabase.from('courses').select('id,name,code,credits,semester')
      .eq('department_id', departmentId).order('semester').order('name'));
    return ok(res, { courses });
  }
  return jsonError(res, 'Unknown action.');
}));

app.post('/api/notes.php', fileUpload.single('file'), route(async (req, res, next) => {
  if (req.query.action !== 'upload') return next();
  const user = requireAuth(req, res);
  if (!user) return;
  const courseId = id(req.body.course_id);
  const title = (req.body.title || '').trim();
  const faculty = (req.body.faculty_name || '').trim();
  const semester = Number(req.body.semester);
  const remarks = (req.body.remarks || '').trim();
  if (!courseId) return jsonError(res, 'Course is required.');
  if (title.length < 3) return jsonError(res, 'Title must be at least 3 characters.');
  if (faculty.length < 2) return jsonError(res, 'Faculty name is required.');
  if (!Number.isInteger(semester) || semester < 1 || semester > 8) return jsonError(res, 'Semester must be 1-8.');
  if (!req.file) return jsonError(res, 'File upload error: no file');
  const course = await findById('courses', courseId);
  if (!course) {
    await fs.rm(req.file.path, { force: true });
    return jsonError(res, 'Invalid course.');
  }

  const fileName = path.basename(req.file.originalname);
  const fileExt = path.extname(fileName).slice(1).toLowerCase();
  const storagePath = `${crypto.randomUUID()}${fileExt ? `.${fileExt}` : ''}`;
  let uploaded = false;
  try {
    const buffer = await fs.readFile(req.file.path);
    const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).upload(storagePath, buffer, {
      contentType: req.file.mimetype,
      upsert: false,
    });
    if (storageError) throw storageError;
    uploaded = true;
    const note = await dataOf(supabase.from('notes').insert({
      id: crypto.randomUUID(),
      uploader_id: user.id,
      course_id: courseId,
      title,
      faculty_name: faculty,
      semester,
      file_name: fileName,
      file_path: storagePath,
      file_size: req.file.size,
      file_type: req.file.mimetype,
      file_ext: fileExt,
      remarks: remarks || null,
    }).select('id').single());
    return ok(res, { note_id: note.id, message: 'Notes uploaded successfully!' });
  } catch (error) {
    if (uploaded) {
      const { error: cleanupError } = await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
      if (cleanupError) console.error('Failed to clean up uploaded object:', cleanupError);
    }
    throw error;
  } finally {
    await fs.rm(req.file.path, { force: true });
  }
}));

app.get('/api/notes.php', route(async (req, res, next) => {
  const action = req.query.action || 'list';
  if (action === 'download') return next();
  if (action === 'delete') {
    const user = requireAuth(req, res);
    if (!user) return;
    const note = await findById('notes', id(req.query.note_id));
    if (!note) return jsonError(res, 'Note not found.', 404);
    if (note.uploader_id !== user.id && user.role !== 'admin') return jsonError(res, 'Permission denied.', 403);
    const { error: storageError } = await supabase.storage.from(STORAGE_BUCKET).remove([note.file_path]);
    if (storageError) throw storageError;
    await dataOf(supabase.from('notes').delete().eq('id', note.id));
    return ok(res, { message: 'Note deleted.' });
  }

  if (action === 'user') {
    const user = requireAuth(req, res);
    if (!user) return;
    if (req.query.type === 'uploads') {
      const notes = await dataOf(supabase.from('notes').select('*').eq('uploader_id', user.id).order('uploaded_at', { ascending: false }));
      const courses = notes.length
        ? await dataOf(supabase.from('courses').select('id,name,code,department_id').in('id', [...new Set(notes.map(note => note.course_id))]))
        : [];
      const departments = courses.length
        ? await dataOf(supabase.from('departments').select('id,name').in('id', [...new Set(courses.map(course => course.department_id))]))
        : [];
      const courseById = new Map(courses.map(course => [course.id, course]));
      const departmentById = new Map(departments.map(department => [department.id, department]));
      return ok(res, { notes: notes.map(note => {
        const course = courseById.get(note.course_id);
        return { ...note, semester: note.semester, course_name: course?.name, course_code: course?.code, dept_name: departmentById.get(course?.department_id)?.name };
      }) });
    }
    const downloads = await dataOf(supabase.from('downloads').select('downloaded_at,note_id')
      .eq('user_id', user.id).order('downloaded_at', { ascending: false }).limit(100));
    const noteIds = [...new Set(downloads.map(download => download.note_id))];
    const notes = noteIds.length ? await dataOf(supabase.from('notes')
      .select('id,title,file_name,file_ext,file_size,course_id').in('id', noteIds)) : [];
    const courseIds = [...new Set(notes.map(note => note.course_id))];
    const courses = courseIds.length ? await dataOf(supabase.from('courses')
      .select('id,name,department_id').in('id', courseIds)) : [];
    const departmentIds = [...new Set(courses.map(course => course.department_id))];
    const departments = departmentIds.length ? await dataOf(supabase.from('departments')
      .select('id,name').in('id', departmentIds)) : [];
    const noteById = new Map(notes.map(note => [note.id, note]));
    const courseById = new Map(courses.map(course => [course.id, course]));
    const departmentById = new Map(departments.map(department => [department.id, department]));
    return ok(res, { downloads: downloads.flatMap(download => {
      const note = noteById.get(download.note_id);
      if (!note) return [];
      const course = courseById.get(note.course_id);
      return [{
        downloaded_at: download.downloaded_at,
        id: note.id,
        title: note.title,
        file_name: note.file_name,
        file_ext: note.file_ext,
        file_size: note.file_size,
        course_name: course?.name,
        dept_name: departmentById.get(course?.department_id)?.name,
      }];
    }) });
  }

  if (action !== 'list') return jsonError(res, 'Unknown action.');
  const departmentId = id(req.query.dept_id);
  const courseId = id(req.query.course_id);
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  let courseIds = null;
  if (departmentId) {
    const courses = await dataOf(supabase.from('courses').select('id').eq('department_id', departmentId));
    courseIds = courses.map(course => course.id);
    if (!courseIds.length) return ok(res, { notes: [], total: 0 });
  }
  let query = supabase.from('notes').select('*', { count: 'exact' }).eq('is_approved', true)
    .order('uploaded_at', { ascending: false }).range(offset, offset + limit - 1);
  if (courseId) query = query.eq('course_id', courseId);
  if (courseIds) query = query.in('course_id', courseIds);
  const { data: notes, count, error } = await query;
  if (error) throw error;
  return ok(res, { notes: await decorateNotes(notes), total: count || 0 });
}));

app.get('/api/notes.php', route(async (req, res, next) => {
  if (req.query.action !== 'download') return next();
  const note = await dataOf(supabase.from('notes').select('*')
    .eq('id', id(req.query.note_id)).eq('is_approved', true).maybeSingle());
  if (!note) return jsonError(res, 'Note not found.', 404);
  const user = req.session.user || null;
  if (!user) {
    const downloadedCourses = req.session.downloaded_courses || [];
    if (!downloadedCourses.includes(note.course_id) && downloadedCourses.length >= FREE_DOWNLOAD_LIMIT) {
      return jsonError(res, 'Please log in to download from more than 2 courses.', 401);
    }
    if (!downloadedCourses.includes(note.course_id)) {
      downloadedCourses.push(note.course_id);
      req.session.downloaded_courses = downloadedCourses;
    }
  }
  const file = await getStorageStream(note.file_path);
  await logDownload(note, user, req);
  const fileName = path.basename(note.file_name);
  const info = `notown - Resource Export\n========================\nTitle: ${note.title}\nFaculty: ${note.faculty_name}\nSemester: ${note.semester}\nFile: ${fileName}\n`;
  const zipName = `${path.parse(note.file_name).name.replace(/[^a-zA-Z0-9_-]/g, '_')}.zip`;
  await sendZip(res, zipName, [{ data: file, name: fileName }, { data: Buffer.from(info), name: 'INFO.txt' }]);
}));

app.post('/api/notes.php', route(async (req, res) => {
  if (req.query.action !== 'download_zip') return jsonError(res, 'Unknown action.');
  const rawIds = Array.isArray(req.body.course_ids) ? req.body.course_ids : [];
  const courseIds = [...new Set(rawIds.map(id).filter(Boolean))];
  if (!courseIds.length) return jsonError(res, 'No courses specified.');
  if (courseIds.length > 20) return jsonError(res, 'Maximum 20 courses per download.');
  const user = req.session.user || null;
  if (!user && courseIds.length > FREE_DOWNLOAD_LIMIT) {
    return jsonError(res, 'Please log in to download from more than 2 courses.', 401);
  }

  const notes = await dataOf(supabase.from('notes').select('*').in('course_id', courseIds)
    .eq('is_approved', true).order('uploaded_at', { ascending: false }));
  if (!notes.length) return jsonError(res, 'No notes found for selected courses.', 404);
  const decorated = await decorateNotes(notes);
  const detailsById = new Map(decorated.map(note => [note.id, note]));
  const entries = [];
  const lines = ['notown - Bulk Export', '====================', `Date: ${new Date().toISOString()}`, ''];
  const seen = new Map();
  for (const note of notes) {
    const details = detailsById.get(note.id);
    const folder = `${details.course_code || 'course'} - ${details.course_name || ''}`.replace(/[\/\\:*?"<>|]/g, '_');
    const fileName = path.basename(note.file_name);
    const key = `${folder}/${fileName}`;
    const occurrence = (seen.get(key) || 0) + 1;
    seen.set(key, occurrence);
    const duplicateSuffix = occurrence > 1 ? ` (${occurrence})` : '';
    const ext = path.extname(fileName);
    const base = path.basename(fileName, ext);
    const storedName = `${folder}/${base}${duplicateSuffix}${ext}`;
    entries.push({ data: await getStorageStream(note.file_path), name: storedName });
    await logDownload(note, user, req);
  }
  for (const courseId of courseIds) {
    const courseNotes = notes.filter(note => note.course_id === courseId);
    const course = detailsById.get(courseNotes[0]?.id);
    if (!course) continue;
    lines.push(`${course.course_code} - ${course.course_name}: ${courseNotes.length} file(s)`);
    entries.push({
      data: Buffer.from(courseNotes.map((note, index) => `${index + 1}. ${note.title} (${note.file_name})`).join('\n')),
      name: `${course.course_code} - ${course.course_name}`.replace(/[\/\\:*?"<>|]/g, '_') + '/CONTENTS.txt',
    });
  }
  await sendZip(res, `notown_${new Date().toISOString().slice(0, 10)}.zip`, entries, lines.join('\n'));
}));

app.get('/api/reviews.php', route(async (req, res) => {
  if (req.query.action !== 'list_reviews') return jsonError(res, 'Unknown action.');
  const reviews = await dataOf(supabase.from('reviews').select('*').eq('is_visible', true)
    .order('created_at', { ascending: false }).limit(50));
  const userIds = [...new Set(reviews.map(review => review.user_id))];
  const users = userIds.length ? await dataOf(supabase.from('users')
    .select('id,username,avatar_color').in('id', userIds)) : [];
  const userById = new Map(users.map(user => [user.id, user]));
  return ok(res, { reviews: reviews.map(review => ({
    id: review.id,
    rating: review.rating,
    headline: review.headline,
    body: review.body,
    created_at: review.created_at,
    username: userById.get(review.user_id)?.username || '',
    avatar_color: userById.get(review.user_id)?.avatar_color,
  })) });
}));

app.post('/api/reviews.php', route(async (req, res) => {
  if (req.query.action === 'add_review') {
    const user = requireAuth(req, res);
    if (!user) return;
    const rating = Number(req.body.rating || 5);
    const headline = bodyValue(req, 'headline').trim();
    const text = bodyValue(req, 'body').trim();
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return jsonError(res, 'Rating must be 1-5.');
    if (headline.length < 3) return jsonError(res, 'Headline is too short.');
    if (text.length < 10) return jsonError(res, 'Review is too short (min 10 chars).');
    const existing = await dataOf(supabase.from('reviews').select('id').eq('user_id', user.id).maybeSingle());
    if (existing) return jsonError(res, 'You have already submitted a review. Thank you!');
    await dataOf(supabase.from('reviews').insert({
      id: crypto.randomUUID(), user_id: user.id, rating, headline, body: text,
    }));
    return ok(res, { message: 'Review submitted - thank you!' });
  }

  if (req.query.action === 'add_complaint') {
    const type = ['bug', 'content', 'suggestion', 'other'].includes(req.body.type) ? req.body.type : 'other';
    const subject = bodyValue(req, 'subject').trim();
    const description = bodyValue(req, 'description').trim();
    if (subject.length < 3) return jsonError(res, 'Subject is too short.');
    if (description.length < 10) return jsonError(res, 'Description is too short (min 10 chars).');
    await dataOf(supabase.from('complaints').insert({
      id: crypto.randomUUID(),
      user_id: req.session.user?.id || null,
      type,
      subject,
      description,
    }));
    return ok(res, { message: 'Feedback submitted. We appreciate your input!' });
  }
  return jsonError(res, 'Unknown action.');
}));

app.use((error, req, res, next) => {
  console.error(error);
  if (!res.headersSent) jsonError(res, 'Internal server error.', 500);
  else next(error);
});

async function start() {
  const { error } = await supabase.from('departments').select('id').limit(1);
  if (error) throw new Error(`Supabase is not ready: ${error.message}`);
  app.listen(PORT, () => console.log(`notown backend listening on http://localhost:${PORT}`));
}

start().catch(error => {
  console.error('Unable to start the Supabase backend:', error.message);
  process.exitCode = 1;
});
