-- Quãng đường quán → khách (km) khi chọn điểm giao trên bản đồ; hiện trong bảng giao hàng, giữ nguyên khi tải lại.
alter table public.orders add column if not exists delivery_km numeric(6,1);
