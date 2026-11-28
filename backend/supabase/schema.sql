CREATE TABLE IF NOT EXISTS public.users (
  id text PRIMARY KEY,
  username varchar(60) NOT NULL UNIQUE,
  email varchar(120) NOT NULL UNIQUE,
  password_hash varchar(255) NOT NULL,
  avatar_color varchar(7) NOT NULL DEFAULT '#554BF9',
  role text NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'faculty', 'admin')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.departments (
  id text PRIMARY KEY,
  name varchar(120) NOT NULL,
  code varchar(15) NOT NULL UNIQUE,
  icon varchar(60) NOT NULL DEFAULT 'book',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.courses (
  id text PRIMARY KEY,
  department_id text NOT NULL REFERENCES public.departments(id) ON DELETE RESTRICT,
  name varchar(150) NOT NULL,
  code varchar(20) NOT NULL UNIQUE,
  credits smallint NOT NULL DEFAULT 3 CHECK (credits BETWEEN 0 AND 255),
  semester smallint NOT NULL DEFAULT 1 CHECK (semester BETWEEN 0 AND 255),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS courses_department_id_idx ON public.courses(department_id);

CREATE TABLE IF NOT EXISTS public.notes (
  id text PRIMARY KEY,
  uploader_id text NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  course_id text NOT NULL REFERENCES public.courses(id) ON DELETE RESTRICT,
  title varchar(200) NOT NULL,
  faculty_name varchar(120) NOT NULL,
  semester smallint NOT NULL CHECK (semester BETWEEN 0 AND 255),
  file_name varchar(255) NOT NULL,
  file_path varchar(512) NOT NULL,
  file_size bigint NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  file_type varchar(80) NOT NULL DEFAULT '',
  file_ext varchar(20) NOT NULL DEFAULT '',
  remarks text,
  download_count integer NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  is_approved boolean NOT NULL DEFAULT true,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notes_uploader_id_idx ON public.notes(uploader_id);
CREATE INDEX IF NOT EXISTS notes_course_id_idx ON public.notes(course_id);
CREATE INDEX IF NOT EXISTS notes_uploaded_at_idx ON public.notes(uploaded_at DESC);

CREATE TABLE IF NOT EXISTS public.downloads (
  id text PRIMARY KEY,
  user_id text REFERENCES public.users(id) ON DELETE SET NULL,
  note_id text NOT NULL REFERENCES public.notes(id) ON DELETE CASCADE,
  ip_address varchar(45),
  downloaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS downloads_user_id_idx ON public.downloads(user_id);
CREATE INDEX IF NOT EXISTS downloads_note_id_idx ON public.downloads(note_id);

CREATE TABLE IF NOT EXISTS public.course_selections (
  id text PRIMARY KEY,
  user_id text REFERENCES public.users(id) ON DELETE SET NULL,
  session_id varchar(128),
  course_id text NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reviews (
  id text PRIMARY KEY,
  user_id text NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  rating smallint NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  headline varchar(120) NOT NULL,
  body text NOT NULL,
  is_visible boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.complaints (
  id text PRIMARY KEY,
  user_id text REFERENCES public.users(id) ON DELETE SET NULL,
  type text NOT NULL DEFAULT 'other' CHECK (type IN ('bug', 'content', 'suggestion', 'other')),
  subject varchar(200) NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_review', 'resolved', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.downloads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;

INSERT INTO public.departments (id, name, code, icon) VALUES
  ('dept-cse', 'Computer Science & Engineering', 'CSE', 'book'),
  ('dept-eee', 'Electrical & Electronic Engineering', 'EEE', 'book'),
  ('dept-bba', 'Business Administration', 'BBA', 'book'),
  ('dept-ce', 'Civil Engineering', 'CE', 'book'),
  ('dept-me', 'Mechanical Engineering', 'ME', 'book'),
  ('dept-math', 'Mathematics', 'MATH', 'book'),
  ('dept-phy', 'Physics', 'PHY', 'book'),
  ('dept-eng', 'English', 'ENG', 'book')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.courses (id, department_id, name, code, credits, semester)
SELECT 'course-' || seed.code, d.id, seed.name, seed.code, seed.credits, seed.semester
FROM (VALUES
  ('CSE','Introduction to Programming','CSE101',3,1),
  ('CSE','Data Structures & Algorithms','CSE201',3,2),
  ('CSE','Database Management Systems','CSE301',3,3),
  ('CSE','Operating Systems','CSE401',3,4),
  ('CSE','Computer Networks','CSE501',3,5),
  ('CSE','Software Engineering','CSE601',3,6),
  ('CSE','Artificial Intelligence','CSE701',3,7),
  ('CSE','Machine Learning','CSE702',3,7),
  ('EEE','Circuit Theory','EEE101',3,1),
  ('EEE','Digital Logic Design','EEE201',3,2),
  ('EEE','Signals & Systems','EEE301',3,3),
  ('EEE','Microprocessors & Microcontrollers','EEE401',3,4),
  ('BBA','Principles of Management','BBA101',3,1),
  ('BBA','Financial Accounting','BBA201',3,2),
  ('BBA','Marketing Management','BBA301',3,3),
  ('BBA','Business Statistics','BBA401',3,4),
  ('CE','Engineering Mechanics','CE101',3,1),
  ('CE','Structural Analysis','CE301',3,3),
  ('ME','Engineering Drawing','ME101',3,1),
  ('ME','Thermodynamics','ME301',3,3),
  ('MATH','Calculus I','MATH101',3,1),
  ('MATH','Linear Algebra','MATH201',3,2),
  ('MATH','Differential Equations','MATH301',3,3),
  ('PHY','Physics I (Mechanics)','PHY101',3,1),
  ('PHY','Physics II (Electromagnetism)','PHY201',3,2),
  ('ENG','English Composition','ENG101',3,1),
  ('ENG','Technical Writing','ENG201',3,2)
) AS seed(department_code, name, code, credits, semester)
JOIN public.departments d ON d.code = seed.department_code
ON CONFLICT (code) DO NOTHING;

INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('notes', 'notes', false, 104857600)
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 104857600;

CREATE OR REPLACE FUNCTION public.increment_note_downloads(note_id text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.notes SET download_count = download_count + 1 WHERE id = note_id;
$$;
REVOKE ALL ON FUNCTION public.increment_note_downloads(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_note_downloads(text) TO service_role;
