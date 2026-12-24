-- Tổng thanh toán (bill QR) chỉ còn tiền món; tiền ship khách trả riêng cho shipper.
-- Đơn chưa gửi QR thì tính lại; đơn đã gửi QR / đã trả tiền giữ nguyên số khách đã thấy.
update public.orders set total=subtotal where payment_status='unpaid' and total<>subtotal;
