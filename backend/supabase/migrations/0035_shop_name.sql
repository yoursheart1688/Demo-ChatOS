-- Web thật bị seed.sql ghi đè tên quán về tên bản khách sạn cũ ("HostIA Demo Homestay") → AI nói sai tên quán.
update public.properties set name='ChatOS Bistro' where id='10000000-0000-4000-8000-000000000001' and name ilike '%HostIA%';
