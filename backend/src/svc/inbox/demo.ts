// Bản chạy thử (không chạy ở bản chính thức): chat mẫu + làm lại demo từ đầu.
import { query } from '../../db.js';
import { deleteChatOrders } from '../order/index.js';
import { deleteChatBookings } from '../booking/index.js';

// Chat mẫu để test ChatOS (quán ăn): đặt món giao tận nơi / mang về, đặt bàn, hỏi giờ mở cửa, khách nước ngoài.
// Chỉ tạo khi hộp thư còn trống — không chèn thêm vào hộp thư đang dùng, không tạo lại chat đã xoá.
export async function seedInbox(propertyId: string) {
  const has = await query<any>('select 1 from svc_inbox.conversations where property_id=$1 limit 1', [
    propertyId,
  ]);
  if (has.rows[0]) return;
  const demos = [
    {
      channel: 'messenger',
      external: 'demo-fnb-delivery',
      name: 'Hoàng Yến',
      mode: 'ai',
      unread: 1,
      items: [
        ['guest', 'Cho mình 2 phở bò tái với 1 trà đào cam sả'],
        ['ai', 'Dạ em ghi nhận 2 Phở bò tái, 1 Trà đào cam sả ạ. Anh/chị muốn mang về hay giao tận nơi ạ?'],
        ['guest', 'giao tận nơi nha, 25 Lê Thánh Tôn, Bến Nghé, Q1'],
      ],
    },
    {
      channel: 'zalo',
      external: 'demo-fnb-takeaway',
      name: 'Đức Anh',
      mode: 'ai',
      unread: 1,
      items: [
        ['guest', 'Cho em 3 cơm gà xối mỡ'],
        ['ai', 'Dạ em ghi nhận 3 Cơm gà xối mỡ ạ. Anh/chị muốn mang về hay giao tận nơi ạ?'],
        ['guest', 'mang về ạ, Trần Đức Anh 0903 456 789'],
      ],
    },
    {
      channel: 'instagram',
      external: 'demo-fnb-table',
      name: 'Bảo Ngọc',
      mode: 'ai',
      unread: 1,
      items: [['guest', 'Tối mai quán còn bàn cho 4 người lúc 19h không ạ?']],
    },
    {
      channel: 'messenger',
      external: 'demo-fnb-hours',
      name: 'Thu Trang',
      mode: 'ai',
      unread: 0,
      items: [['guest', 'Quán mở cửa mấy giờ vậy?']],
    },
    {
      channel: 'web',
      external: 'demo-fnb-foreign',
      name: 'Sarah Johnson',
      mode: 'ai',
      unread: 1,
      items: [['guest', 'Hi, can I order 2 spaghetti bolognese for delivery?']],
    },
  ];
  for (const d of demos) {
    const ins = await query<any>(
      `insert into svc_inbox.conversations(property_id,channel,external_user_id,guest_display_name,mode,unread_count,last_message_at) values($1,$2,$3,$4,$5,$6,now()) on conflict(property_id,channel,external_user_id) do update set guest_display_name=excluded.guest_display_name returning id`,
      [propertyId, d.channel, d.external, d.name, d.mode, d.unread],
    );
    const id = ins.rows[0].id;
    const count = await query<any>(
      'select count(*)::int as n from svc_inbox.messages where conversation_id=$1',
      [id],
    );
    if (count.rows[0].n) continue;
    for (let i = 0; i < d.items.length; i++) {
      const [role, content] = d.items[i];
      const ago = (d.items.length - i) * 3;
      await query(
        "insert into svc_inbox.messages(conversation_id,role,content,direction,delivery_status,sender_name,created_at) values($1,$2,$3,$4,'sent',$5,now()-($6||' minutes')::interval)",
        [id, role, content, role === 'guest' ? 'in' : 'out', role === 'guest' ? d.name : null, ago],
      );
    }
    const last = d.items[d.items.length - 1][1];
    await query('update svc_inbox.conversations set last_message_preview=$2 where id=$1', [id, last]);
  }
}

// Xoá hết chat (kèm tin nhắn, thông tin khách, tóm tắt… — xoá dây chuyền) và đơn / đặt bàn lên từ chat, rồi tạo lại chat mẫu.
export async function resetInbox(propertyId: string) {
  await deleteChatOrders(propertyId);
  await deleteChatBookings(propertyId);
  await query('delete from svc_inbox.conversations where property_id=$1', [propertyId]);
  await seedInbox(propertyId);
}
