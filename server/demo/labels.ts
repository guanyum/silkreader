import type { Language } from '../shared/languages'

// Only the demo notice has no equivalent in the reader's locale files.
const notices: Record<Language, [string, string]> = {
  en: ['Read-only demo', 'These posts and AI responses are samples. Refresh to reset your changes.'],
  zh: ['只读演示', '帖子和 AI 回答均为示例。刷新页面后，所有操作都会重置。'],
  ja: ['閲覧デモ', '投稿と AI の回答はサンプルです。ページを再読み込みすると変更はリセットされます。'],
  es: ['Demo de solo lectura', 'Las publicaciones y las respuestas de IA son ejemplos. Recarga la página para restablecer los cambios.'],
  ar: ['عرض للقراءة فقط', 'المنشورات وإجابات الذكاء الاصطناعي أمثلة. حدّث الصفحة لإلغاء تغييراتك.'],
  pt: ['Demo somente leitura', 'As publicações e as respostas da IA são exemplos. Recarregue a página para desfazer as alterações.'],
  hi: ['केवल पढ़ने का डेमो', 'पोस्ट और AI के जवाब उदाहरण हैं। पेज रीफ़्रेश करने पर बदलाव हट जाएँगे।'],
  id: ['Demo hanya baca', 'Postingan dan jawaban AI adalah contoh. Muat ulang halaman untuk mengatur ulang perubahan.'],
  vi: ['Bản demo chỉ đọc', 'Bài viết và câu trả lời AI là ví dụ. Tải lại trang để đặt lại các thay đổi.'],
  th: ['สาธิตแบบอ่านอย่างเดียว', 'โพสต์และคำตอบจาก AI เป็นตัวอย่าง รีเฟรชหน้าเพื่อรีเซ็ตการเปลี่ยนแปลง'],
  ko: ['읽기 전용 데모', '게시물과 AI 답변은 예시입니다. 새로고침하면 변경 사항이 초기화됩니다.'],
  tr: ['Salt okunur demo', 'Gönderiler ve yapay zekâ yanıtları örnektir. Değişiklikleri sıfırlamak için sayfayı yenileyin.'],
  fa: ['دموی فقط خواندنی', 'پست‌ها و پاسخ‌های هوش مصنوعی نمونه هستند. برای لغو تغییرات، صفحه را تازه کنید.'],
  fr: ['Démo en lecture seule', 'Les publications et les réponses de l’IA sont des exemples. Actualisez la page pour annuler les modifications.'],
  de: ['Schreibgeschützte Demo', 'Beiträge und KI-Antworten sind Beispiele. Beim Neuladen werden Änderungen zurückgesetzt.'],
}
export const notice = (lang: Language) => notices[lang]
