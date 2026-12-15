-- เพิ่มคอลัมน์เปิด/ปิดรับสมัคร Tester ในหน้า admin
-- รันใน Supabase SQL Editor ครั้งเดียว ก่อนกดสวิตช์รับสมัคร Tester ในหน้า admin

alter table public.event_config add column if not exists tester_open boolean not null default true;
