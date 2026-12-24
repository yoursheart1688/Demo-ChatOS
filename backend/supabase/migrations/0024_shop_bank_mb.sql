-- Tài khoản nhận tiền của quán (QR thanh toán đơn): MB Bank (Ngân hàng Quân Đội), BIN VietQR 970422.
update public.properties
set bank_bin='970422', bank_account='525662611', bank_account_name='LÊ THÁI ĐĂNG', bank_name='Quân Đội (MB Bank)'
where slug='hostia-demo-homestay';
