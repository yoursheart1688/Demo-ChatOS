-- Demo data; safe to re-run. UUIDs are fixed for convenient local testing.
insert into svc_shop.properties (id,name,slug,address)
values ('10000000-0000-4000-8000-000000000001','HostIA Demo Homestay','hostia-demo-homestay','212B/2B Nguyễn Trãi, Cầu Ông Lãnh, Hồ Chí Minh 700000, Việt Nam')
on conflict (slug) do nothing; -- không ghi đè tên / địa chỉ quán mà migration đã đặt
