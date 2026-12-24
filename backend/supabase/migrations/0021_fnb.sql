begin;
-- ChatOST chuyển sang F&B: gọi món mang về / giao hàng (shipper), đặt bàn, thanh toán QR.
-- Bảng khách sạn cũ (room_types, rooms, reservations…) giữ nguyên trong DB nhưng không dùng nữa.

alter table public.properties add column if not exists open_time time not null default '07:00';
alter table public.properties add column if not exists close_time time not null default '22:00';
alter table public.properties add column if not exists delivery_fee bigint not null default 15000 check (delivery_fee >= 0);

-- Địa chỉ khách (giao hàng) trong panel Tích hợp
alter table public.guest_profiles add column if not exists address text;

create table if not exists public.menu_items (
 id uuid primary key default gen_random_uuid(),
 property_id uuid not null references public.properties(id) on delete cascade,
 category text not null,
 name text not null,
 description text,
 price bigint not null check (price >= 0),
 sort integer not null default 0,
 is_active boolean not null default true
);
create index if not exists menu_items_property_idx on public.menu_items(property_id,category,sort);

create table if not exists public.dining_tables (
 id uuid primary key default gen_random_uuid(),
 property_id uuid not null references public.properties(id) on delete cascade,
 code text not null,
 area text not null,
 seats integer not null check (seats between 1 and 50),
 is_active boolean not null default true,
 unique (property_id, code)
);

create table if not exists public.table_bookings (
 id uuid primary key default gen_random_uuid(),
 property_id uuid not null references public.properties(id) on delete cascade,
 conversation_id uuid references public.conversations(id) on delete set null,
 code text not null unique,
 guest_name text,
 guest_phone text,
 party_size integer not null check (party_size between 1 and 50),
 booked_at timestamptz not null,
 duration_minutes integer not null default 120 check (duration_minutes between 30 and 480),
 table_id uuid references public.dining_tables(id) on delete set null,
 area text,
 status text not null default 'booked' check (status in ('booked','seated','completed','cancelled','no_show')),
 notes text,
 source text not null default 'ai_chat',
 created_at timestamptz not null default now()
);
create index if not exists table_bookings_time_idx on public.table_bookings(property_id,booked_at);
create index if not exists table_bookings_conv_idx on public.table_bookings(conversation_id,created_at);

create table if not exists public.orders (
 id uuid primary key default gen_random_uuid(),
 property_id uuid not null references public.properties(id) on delete cascade,
 conversation_id uuid references public.conversations(id) on delete set null,
 code text not null unique,
 fulfillment text not null default 'takeaway' check (fulfillment in ('takeaway','delivery','dine_in')),
 status text not null default 'confirmed' check (status in ('confirmed','preparing','ready','delivering','completed','cancelled')),
 items jsonb not null default '[]'::jsonb,   -- [{menu_item_id,name,price,qty,note}] — giá lấy từ thực đơn lúc lên đơn
 subtotal bigint not null default 0 check (subtotal >= 0),
 delivery_fee bigint not null default 0 check (delivery_fee >= 0),
 total bigint not null default 0 check (total >= 0),
 guest_name text,
 guest_phone text,
 address text,
 wanted_at timestamptz,                       -- giờ khách muốn lấy / nhận hàng
 shipper_name text,
 shipper_phone text,
 payment_status text not null default 'unpaid' check (payment_status in ('unpaid','qr_sent','paid')),
 qr_sent_at timestamptz,
 paid_at timestamptz,
 notes text,
 source text not null default 'ai_chat',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists orders_conv_idx on public.orders(conversation_id,created_at);
create index if not exists orders_property_idx on public.orders(property_id,created_at);

alter table public.menu_items enable row level security;
alter table public.dining_tables enable row level security;
alter table public.table_bookings enable row level security;
alter table public.orders enable row level security;
create policy menu_items_staff_all on public.menu_items for all to authenticated using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy dining_tables_staff_all on public.dining_tables for all to authenticated using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy table_bookings_staff_all on public.table_bookings for all to authenticated using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));
create policy orders_staff_all on public.orders for all to authenticated using (public.is_property_member(property_id)) with check (public.is_property_member(property_id));

-- ---------- dữ liệu demo F&B ----------
update public.properties set name='ChatOST Bistro', address='12 Đường Trần Phú, Phường 4, Đà Lạt, Lâm Đồng'
 where id='10000000-0000-4000-8000-000000000001';

insert into public.menu_items (id,property_id,category,name,description,price,sort) values
 ('50000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','Món chính','Phở bò tái','Bánh phở, bò tái, hành, rau thơm.',65000,1),
 ('50000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','Món chính','Cơm gà xối mỡ','Gà giòn, cơm chiên, dưa leo.',59000,2),
 ('50000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','Món chính','Bún bò Huế','Nước dùng sả, giò heo, chả cua.',69000,3),
 ('50000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','Món chính','Mì Ý sốt bò bằm','Spaghetti, sốt cà chua bò bằm.',89000,4),
 ('50000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','Món nhẹ','Gỏi cuốn tôm thịt (3 cuốn)','Kèm nước chấm tương đậu.',45000,1),
 ('50000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','Món nhẹ','Khoai tây chiên','Khoai giòn, sốt cà.',39000,2),
 ('50000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','Đồ uống','Cà phê sữa đá','Cà phê phin Đà Lạt.',35000,1),
 ('50000000-0000-4000-8000-000000000008','10000000-0000-4000-8000-000000000001','Đồ uống','Trà đào cam sả','',45000,2),
 ('50000000-0000-4000-8000-000000000009','10000000-0000-4000-8000-000000000001','Đồ uống','Sinh tố bơ','Bơ sáp Lâm Đồng.',49000,3),
 ('50000000-0000-4000-8000-000000000010','10000000-0000-4000-8000-000000000001','Tráng miệng','Bánh flan caramel','',25000,1)
on conflict (id) do update set category=excluded.category,name=excluded.name,description=excluded.description,price=excluded.price,sort=excluded.sort,is_active=true;

insert into public.dining_tables (id,property_id,code,area,seats) values
 ('60000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','T01','Trong nhà',2),
 ('60000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','T02','Trong nhà',2),
 ('60000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','T03','Trong nhà',4),
 ('60000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','T04','Trong nhà',4),
 ('60000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000001','S01','Sân vườn',4),
 ('60000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','S02','Sân vườn',6),
 ('60000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','P01','Phòng riêng',10)
on conflict (id) do update set code=excluded.code,area=excluded.area,seats=excluded.seats,is_active=true;
commit;
