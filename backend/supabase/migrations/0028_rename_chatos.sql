-- Đổi tên sản phẩm ChatOST → ChatOS (tên quán mẫu).
update public.properties set name=replace(name,'ChatOST','ChatOS') where name like '%ChatOST%';
