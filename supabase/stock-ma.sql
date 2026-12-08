-- 個股日線加上週線（5 日）、月線（20 日）、年線（240 日）均線
-- 在 Supabase → SQL Editor 執行一次即可（可重複執行）

-- 1. 新增欄位
alter table dmao_stock_prices
  add column if not exists ma5 numeric,    -- 週線（5 日均線）
  add column if not exists ma20 numeric,   -- 月線（20 日均線）
  add column if not exists ma240 numeric;  -- 年線（240 日均線）

-- 2. 依現有收盤價補齊所有舊資料（天數不足的日子留空）
with w as (
  select ticker, date,
    avg(close) over (partition by ticker order by date rows between 4 preceding and current row)   as a5,
    avg(close) over (partition by ticker order by date rows between 19 preceding and current row)  as a20,
    avg(close) over (partition by ticker order by date rows between 239 preceding and current row) as a240,
    row_number() over (partition by ticker order by date) as n
  from dmao_stock_prices
)
update dmao_stock_prices p set
  ma5   = case when w.n >= 5   then round(w.a5, 4)   end,
  ma20  = case when w.n >= 20  then round(w.a20, 4)  end,
  ma240 = case when w.n >= 240 then round(w.a240, 4) end
from w
where p.ticker = w.ticker and p.date = w.date;

-- 之後新寫入的日線，由程式（/api/stock-history、/api/stock-refresh-all）寫入時一併重算
