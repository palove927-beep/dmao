-- 帳號與個人清單
-- 在 Supabase → SQL Editor 執行一次即可

-- 帳號：註冊時填名字＋自訂代碼，管理員核准後即可用代碼登入
create table if not exists user_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,               -- 登入代碼（直接存代碼）
  status text not null default 'pending',  -- pending 待審核／approved 已核准／rejected 已拒絕
  role text not null default 'member',     -- member 一般／advanced 進階（可看課程內容）／editor 可編輯文章與標記／admin 管理員
  created_at timestamptz default now(),
  approved_at timestamptz,
  last_login_at timestamptz
);

-- 個人清單：追蹤清單（track）與群組比較（compare），整份群組存成 JSON
create table if not exists user_lists (
  user_id uuid not null references user_accounts(id) on delete cascade,
  kind text not null,                       -- track／compare
  data jsonb not null,
  updated_at timestamptz default now(),
  primary key (user_id, kind)
);

-- 只允許伺服器端（service role）讀寫
alter table user_accounts enable row level security;
alter table user_lists enable row level security;
