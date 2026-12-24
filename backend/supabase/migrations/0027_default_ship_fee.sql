-- Phí ship mặc định (khi chưa tính được km) = mức 2 km đầu của bảng giá theo km (16.000đ), cho khớp với panel và AI.
update public.properties set delivery_fee=16000 where slug='hostia-demo-homestay';
