// AI-service: kiến thức AI học được (câu chủ quán / nhân viên trả lời), câu hỏi đang chờ chủ quán,
// và lịch sử chat đọc cho AI (loadHistory).
import { query } from '../../db.js';
import { transcript } from '../inbox/index.js';
import { fold, type Turn } from './extract.js';
// Tin nhắn bị thu hồi / sửa → câu AI đã học từ tin đó bị xoá / sửa theo
export async function forgetLearnedFrom(messageId: string) {
  await query('delete from svc_ai.kb_chunks where source_message_id=$1', [messageId]);
}
export async function editLearnedFrom(messageId: string, oldText: string, newText: string) {
  await query(
    'update svc_ai.kb_chunks set content=left(content,length(content)-length($2))||$3 where source_message_id=$1 and right(content,length($2))=$2',
    [messageId, oldText, newText],
  );
}
export async function latestOpenQuestion(conversationId: string) {
  return (
    (
      await query<any>(
        "select id,question,topic from svc_ai.open_questions where conversation_id=$1 and status='open' order by created_at desc limit 1",
        [conversationId],
      )
    ).rows[0] || null
  );
}
// Lưu câu trả lời của nhân viên làm kiến thức; trả về mã câu vừa học
export async function learnOwnerAnswer(
  propertyId: string,
  topic: string,
  question: string,
  answer: string,
  openQuestionId?: string | null,
) {
  const id = (
    await query<any>(
      'insert into svc_ai.kb_chunks(property_id,source,content) values($1,$2,$3) returning id',
      [propertyId, 'owner_answer:' + topic, `[${topic}] ${question.trim()}\n${answer.trim()}`],
    )
  ).rows[0].id;
  if (openQuestionId)
    await query(
      "update svc_ai.open_questions set status='answered',answer=$2,answered_at=now() where id=$1",
      [openQuestionId, answer.trim()],
    );
  return id;
}

export async function linkLearnedToMessage(kbId: string, messageId: string) {
  await query('update svc_ai.kb_chunks set source_message_id=$2 where id=$1', [kbId, messageId]);
}
export async function openQuestions(propertyId: string) {
  return (
    await query<any>(
      "select * from svc_ai.open_questions where property_id=$1 and status='open' order by created_at desc",
      [propertyId],
    )
  ).rows;
}
export async function answeredQuestion(propertyId: string, id: string) {
  return (
    (
      await query<any>(
        "select * from svc_ai.open_questions where id=$1 and property_id=$2 and status='answered'",
        [id, propertyId],
      )
    ).rows[0] || null
  );
}
// Trả lời 1 câu đang mở; các câu đang mở cùng chủ đề (trừ 'khac') đóng luôn; câu trả lời thành kiến thức của AI
export async function answerOpenQuestion(propertyId: string, id: string, answer: string) {
  const q = (
    await query<any>("select * from svc_ai.open_questions where id=$1 and property_id=$2 and status='open'", [
      id,
      propertyId,
    ])
  ).rows[0];
  if (!q) return null;
  const answered = (
    await query<any>(
      "update svc_ai.open_questions set status='answered',answer=$1,answered_at=now() where property_id=$2 and status='open' and (id=$3 or (topic=$4 and topic<>'khac')) returning *",
      [answer, propertyId, q.id, q.topic],
    )
  ).rows;
  await query('insert into svc_ai.kb_chunks(property_id,source,content) values($1,$2,$3)', [
    propertyId,
    'owner_answer:' + q.topic,
    `[${q.topic}] ${q.question}\n${answer}`,
  ]);
  return { ...answered.find((x: any) => x.id === q.id), closed: answered };
}

// ---------- Lịch sử chat cho AI ----------
export async function loadHistory(id?: string | null, since?: Date | string | null): Promise<Turn[]> {
  if (!id) return [];
  // tin nhắn thoại đã chép lời (transcript) được đọc như lời khách / lễ tân đã nhắn
  const rows = await transcript(id, since);
  return rows.slice(-60).map((r: any) => ({
    ...r,
    content: String(r.content || ''),
    tool_payload: typeof r.tool_payload === 'string' ? safeJson(r.tool_payload) : r.tool_payload,
  }));
}
const safeJson = (s: string) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

// Tiện ích khách hay hỏi → khoá chủ đề (amen:<tên>) để gộp câu hỏi chờ chủ quán và câu trả lời đã học.
const AMENITIES: [RegExp, string, string][] = [
  [/dau xe|do xe|gui xe|bai xe|de xe|parking|park/, 'chỗ đậu xe', 'parking'],
  [/wifi|wi-fi|internet/, 'wifi', 'Wi-Fi'],
  [/an sang|breakfast|bua sang/, 'bữa sáng', 'breakfast'],
  [/\bbep\b|nau an|kitchen|cook/, 'bếp nấu ăn', 'the kitchen'],
  [/ho boi|be boi|pool/, 'hồ bơi', 'a pool'],
  [/giat|laundry/, 'giặt ủi', 'laundry'],
  [/hut thuoc|smok/, 'việc hút thuốc', 'smoking'],
  [/may suoi|suoi am|heater|heating/, 'máy sưởi', 'heating'],
  [/dieu hoa|may lanh|air ?con/, 'điều hoà', 'air conditioning'],
  [/nong lanh|nuoc nong|hot water/, 'nước nóng', 'hot water'],
  [/may say|hair ?dryer/, 'máy sấy tóc', 'a hair dryer'],
  [/tivi|\btv\b|netflix/, 'TV', 'TV'],
  [/thang may|elevator|\blift\b/, 'thang máy', 'an elevator'],
  [/sac xe|ev charg/, 'sạc xe điện', 'EV charging'],
  [/thue xe|motorbike|scooter|bike rental/, 'thuê xe máy', 'motorbike rental'],
  [/bbq|nuong/, 'BBQ', 'BBQ'],
];

// ---------- Câu cần chủ nhà trả lời (open_questions → kb_chunks source 'owner_answer:<chủ đề>') ----------
export async function ownerAnswer(propertyId: string, topic: string): Promise<string | null> {
  if (!propertyId) return null;
  const row = (
    await query<any>(
      'select content from svc_ai.kb_chunks where property_id=$1 and source=$2 order by id desc limit 1',
      [propertyId, 'owner_answer:' + topic],
    )
  ).rows[0];
  return row ? String(row.content).split('\n').slice(1).join('\n').trim() || null : null;
}
// Mỗi hội thoại chỉ giữ một câu mở cho mỗi chủ đề.
export async function recordOpenQuestion(
  propertyId: string,
  conversationId: string | null | undefined,
  question: string,
  topic: string,
) {
  if (!propertyId || !conversationId) return;
  await query(
    "insert into svc_ai.open_questions(property_id,conversation_id,question,topic) select $1,$2,$3,$4 where not exists(select 1 from svc_ai.open_questions where conversation_id=$2 and topic=$4 and status='open')",
    [propertyId, conversationId, question.trim(), topic],
  );
}
// Chủ đề của câu khách (cùng khoá với topicAnswer) — dùng khi agent LLM chuyển cho lễ tân vì thiếu thông tin.
export function ownerTopicOf(raw: string) {
  const q = fold(raw),
    amen = AMENITIES.find(([re]) => re.test(q));
  return /thanh toan|tra tien|tien mat|cash|card|visa|chuyen khoan|\bpay/.test(q)
    ? 'payment'
    : /chinh sach|policy|hoan coc|hoan tien|refund/.test(q)
      ? 'policy'
      : amen
        ? 'amen:' + amen[1]
        : /bao xa|how far|\bnear\b|nearby|close to|gan (cho|trung tam|ho|bien)/.test(q)
          ? 'near'
          : 'khac';
}
