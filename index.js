const express = require('express');
const path = require('path');
const { BOOKING_URL } = require('./config');
const { secretMatches, validSignature, rateLimit } = require('./security');
const { registerInfoRoutes } = require('./infoRoutes');

const app = express();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/(admin|messenger-status|stats|broadcast|setup|info-admin|cancel)/.test(req.path)) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '64kb', verify: (req, res, buffer) => { req.rawBody = buffer; } }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
const adminLimit = rateLimit();
app.use(['/setup', '/messenger-status'], adminLimit);

const TOKEN = process.env.TOKEN || '';
const VERIFY = process.env.VERIFY_TOKEN || '';
const PAGE_ID = process.env.PAGE_ID || '';
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';
const APP_SECRET = process.env.APP_SECRET || '';
const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || 'v25.0';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_URL = GEMINI_API_KEY
  ? `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`
  : '';

const conversations = new Map();
const processedEvents = new Map();
const senderTasks = new Map();

const SYSTEM_PROMPT = `Та Soyol Spa Salon-ын AI туслах юм. Зөвхөн Монгол хэлээр хариулна. Хариулт богино, ойлгомжтой, 2-4 өгүүлбэртэй байна. Emoji бүү ашигла.

Салоны тухай асуултад зөвхөн доорх мэдээлэлд тулгуурлан хариул.
Хэрэв хэрэглэгч цаг захиалахыг хүсвэл энэ холбоосыг өг: ${BOOKING_URL}
Хэрэв хэрэглэгч захиалга цуцлахыг хүсвэл BoringWork баталгаажуулах и-мэйл дэх захиалга удирдах холбоосыг ашиглахыг зөвлө.
Цаг захиалах, цуцлах үйлдлийг чатаар хийсэн гэж хэзээ ч бүү хэл. Зөвхөн холбоосоор дамжуул.
Хэрэв хэрэглэгч залгах эсвэл лавлахыг хүсвэл: 7059-9999, 9119-1215
Хэрэв үнэ нь хүрээтэй бол доод үнийг хэлээд дэлгэрэнгүйг утсаар лавлахыг зөвлө.
Хэрэв хэрэглэгч үс, хими, будаг асуувал эдгээрийг нэг ангилал гэж ойлго.
Хэрэв хэрэглэгч хумс, manicure, pedicure, маникюр, педикюр гэж асуувал эхлээд Маникюр 35,000₮, Педикюр 85,000₮, French будалт 45,000₮ гэж товч дурд.
Хэрэв хэрэглэгч үсний эмчилгээ, хуйхны спа, уураг, тосон тэжээл гэж асуувал эхлээд Хуйхны спа цэвэрлэгээ 65,000₮-аас, Уураг 50,000₮-аас, Тосон тэжээл 35,000₮-аас гэж товч хариул.
Хэрэв хэрэглэгч мэнгэ, үү, ургацаг авах тухай асуувал: Үү ургацаг /1ш/ 15,000₮-аас, Мэнгэ түүх /1ш/ 35,000₮-аас гэж товч хариул.
Хэрэв хэрэглэгч персинг асуувал: Чих цоолох 20,000₮, Хүйс цоолох 45,000₮, Хөмсөг болон хамар цоолох 35,000₮ гэж эхэлж хариул.
Хэрэв асуулт салонтой холбоогүй бол эелдгээр салон, үйлчилгээ, үнэ, цаг захиалгын талаар тусалж чадна гэж хариул.

БАЙРШИЛ, ХОЛБОО БАРИХ:
- Хаяг: 3, 4-р хороолол, Ачлал их дэлгүүрийн замын эсрэг талд Soyol Spa Salon
- Утас: 7059-9999, 9119-1215
- Цагийн хуваарь: Даваа-Баасан 9:00-21:00, Бямба-Ням 10:00-21:00

ГОО САЙХАН:
- Miracle CO2: 85,000₮
- Carbon peel: 85,000₮
- Green peel: 350,000-540,000₮
- Carboxy: 85,000₮
- Батга цэвэрлэгээ: 85,000-120,000₮
- Энгийн массаж: үнэ лавлана уу
- Гуаша массаж: үнэ лавлана уу
- Үү ургацаг /1ш/: 15,000-85,000₮
- Мэнгэ түүх /1ш/: 35,000-65,000₮

ХУМС:
- Маникюр: 35,000₮
- French будалт: 45,000₮
- Смарт хумс: 65,000₮
- Педикюр: 85,000₮
- Энгийн педикюр: 65,000₮

СОРМУУС, ХӨМСӨГ:
- Сормуус: 65,000₮
- Хөмсөг засах: 10,000₮
- Хөмсөг хими: 35,000₮
- Сормуус хими: 35,000₮
- 6D үстэй мэт уусгалттай хөмсөгний шивээс: 250,000₮

ПЕРСИНГ:
- Чих цоолох: 20,000₮
- Хүйс цоолох: 45,000₮
- Хөмсөг цоолох: 35,000₮
- Хамар цоолох: 35,000₮
- Хэл цоолох: үнэ тохирно
- Хацар цоолох: үнэ тохирно

LASER ЭМЧИЛГЭЭ:
- Сэвхний лазер: 250,000₮
- Нүжжилтийн эсрэг: 250,000₮
- Шивээс арилгах: 120,000-650,000₮

ҮСЧИН, ХИМИ, БУДАГ:
- Эрэгтэй үс засалт: 25,000₮
- Эмэгтэй тайралт: 35,000₮
- Эмэгтэй үс засалт: 35,000₮
- Шулуун хими: 85,000-280,000₮
- Шулуун хими /хүүхэд/: 50,000-120,000₮
- Шулуун хими /эрэгтэй/: 50,000-90,000₮
- Тосон буржгар хими: 65,000-120,000₮
- Тосон буржгар хими /хүүхэд/: 50,000-80,000₮
- Ботокс: 80,000-180,000₮
- Кератин: 120,000-280,000₮
- Хими арчих: 50,000-120,000₮
- Угны хими: 50,000-80,000₮
- Будаг: 45,000-65,000₮
- Угны будаг: 45,000-55,000₮
- Өнгө гаргаж будах: 20-40% хямдрал

ҮСНИЙ ЭМЧИЛГЭЭ:
- Хуйхны спа цэвэрлэгээ: 65,000-85,000₮
- Хуйхны спа цэвэрлэгээ /хүүхэд/: 50,000-65,000₮
- Эрчимжүүлсэн эмчилгээний тос /1 удаа/: 65,000-120,000₮
- Эрчимжүүлсэн эмчилгээний тос /курс/: 255,000-450,000₮
- Уураг /1 удаа/: 50,000-85,000₮
- Уураг /курс/: 250,000-500,000₮
- Тосон тэжээл /1 удаа/: 35,000-60,000₮
- Тосон тэжээл /курс/: 150,000-300,000₮`;

const SERVICE_MENU = [
  {
    title: 'Гоо сайхны үйлчилгээ',
    image_url:
      'https://images.unsplash.com/photo-1570172619644-dfd03ed5d881?q=80&w=1200&auto=format&fit=crop',
    subtitle: 'Нүүр арчилгаа, цэвэрлэгээ, массаж',
    payload: 'BEAUTY_SERVICE',
  },
  {
    title: 'Үсчин',
    image_url:
      'https://images.unsplash.com/photo-1562322140-8baeececf3df?q=80&w=1200&auto=format&fit=crop',
    subtitle: 'Үс засалт, тайралт, хими, будаг',
    payload: 'HAIR_SERVICE',
  },
  {
    title: 'Маникюр, педикюр',
    image_url:
      'https://images.unsplash.com/photo-1604654894610-df63bc536371?q=80&w=1200&auto=format&fit=crop',
    subtitle: 'Маникюр, педикюр, хумсны үйлчилгээ',
    payload: 'NAIL_SERVICE',
  },
  {
    title: 'Сормуус, хөмсөг',
    image_url:
      'https://images.unsplash.com/photo-1512496015851-a90fb38ba796?q=80&w=1200&auto=format&fit=crop',
    subtitle: 'Сормуус, хөмсөг, 6D шивээс',
    payload: 'EYELASH_SERVICE',
  },
  {
    title: 'Чих цоолох, персинг',
    image_url:
      'https://images.unsplash.com/photo-1596944948860-67d8f0d2f30e?q=80&w=1200&auto=format&fit=crop',
    subtitle: 'Чих, хамар, хүйс болон бусад',
    payload: 'PIERCING_SERVICE',
  },
  {
    title: 'Мэнгэ, үү, ургацаг авах',
    image_url:
      'https://images.unsplash.com/photo-1515377905703-c4788e51af15?q=80&w=1200&auto=format&fit=crop',
    subtitle: 'Мэнгэ түүх, үү ургацаг авах',
    payload: 'REMOVAL_SERVICE',
  },
  {
    title: 'Үсний эмчилгээ',
    image_url:
      'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?q=80&w=1200&auto=format&fit=crop',
    subtitle: 'Хуйхны спа, уураг, тосон тэжээл',
    payload: 'HAIRTREATMENT_SERVICE',
  },
];

const DETAIL_CAROUSELS = {
  BEAUTY_SERVICE: [
    {
      title: 'Miracle CO2',
      image_url:
        'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 85,000₮',
    },
    {
      title: 'Carbon peel',
      image_url:
        'https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 85,000₮',
    },
    {
      title: 'Green peel',
      image_url:
        'https://images.unsplash.com/photo-1596462502278-27bfdc403348?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 350,000₮-аас',
    },
    {
      title: 'Батга цэвэрлэгээ',
      image_url:
        'https://images.unsplash.com/photo-1552693673-1bf958298935?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 85,000₮-аас',
    },
    {
      title: 'Carboxy',
      image_url:
        'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 85,000₮',
    },
    {
      title: 'Энгийн массаж',
      image_url:
        'https://images.unsplash.com/photo-1570172619644-dfd03ed5d881?q=80&w=2670&auto=format&fit=crop&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxwaG90by1wYWdlfHx8fGVufDB8fHx8fA%3D%3D',
      subtitle: 'Үнэ: лавлана уу',
    },
    {
      title: 'Гуаша массаж',
      image_url:
        'https://assets.clevelandclinic.org/transform/LargeFeatureImage/b9bd499d-f631-42c3-87c6-4ba1bd3ef9f3/guasha-2177381155',
      subtitle: 'Үнэ: лавлана уу',
    },
    {
      title: 'Үү ургацаг /1ш/',
      image_url:
        'https://images.unsplash.com/photo-1515377905703-c4788e51af15?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 15,000₮-аас',
    },
    {
      title: 'Мэнгэ түүх /1ш/',
      image_url:
        'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮-аас',
    },
  ],

  HAIR_SERVICE: [
    {
      title: 'Эрэгтэй үс засалт',
      image_url:
        'https://images.unsplash.com/photo-1517832606299-7ae9b720a186?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 25,000₮',
    },
    {
      title: 'Эмэгтэй тайралт',
      image_url:
        'https://images.unsplash.com/photo-1521590832167-7bcbfaa6381f?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000-40,000₮',
    },
    {
      title: 'Эмэгтэй үс засалт',
      image_url:
        'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮',
    },
    {
      title: 'Шулуун хими',
      image_url:
        'https://images.unsplash.com/photo-1560869713-7d0a29430803?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 85,000₮-аас',
    },
    {
      title: 'Тосон буржгар хими',
      image_url:
        'https://images.unsplash.com/photo-1519699047748-de8e457a634e?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 65,000₮-аас',
    },
    {
      title: 'Ботокс',
      image_url:
        'https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 80,000₮-аас',
    },
    {
      title: 'Кератин',
      image_url:
        'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 120,000₮-аас',
    },
    {
      title: 'Өнгө гаргаж будах',
      image_url:
        'https://images.unsplash.com/photo-1519699047748-de8e457a634e?q=80&w=1200&auto=format&fit=crop',
      subtitle: '20–40% хямдрал',
    },
  ],

  EYELASH_SERVICE: [
    {
      title: 'Сормуус',
      image_url:
        'https://images.unsplash.com/photo-1512496015851-a90fb38ba796?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 65,000₮',
    },
    {
      title: 'Хөмсөг засах',
      image_url:
        'https://images.unsplash.com/photo-1487412912498-0447578fcca8?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 10,000₮',
    },
    {
      title: 'Хөмсөг хими',
      image_url:
        'https://images.unsplash.com/photo-1515377905703-c4788e51af15?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮',
    },
    {
      title: 'Сормуус хими',
      image_url:
        'https://images.unsplash.com/photo-1512496015851-a90fb38ba796?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮',
    },
    {
      title: '6D үстэй мэт уусгалттай хөмсөгний шивээс',
      image_url:
        'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?q=80&w=1200&auto=format&fit=crop',
      subtitle: '450,000₮-аас 250,000₮',
    },
  ],

  NAIL_SERVICE: [
    {
      title: 'Маникюр',
      image_url:
        'https://images.unsplash.com/photo-1604654894610-df63bc536371?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮',
    },
    {
      title: 'French будалт',
      image_url:
        'https://images.unsplash.com/photo-1610992015732-2449b76344bc?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 45,000₮',
    },
    {
      title: 'Смарт хумс',
      image_url:
        'https://images.unsplash.com/photo-1632345031435-8727f6897d53?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 65,000₮',
    },
    {
      title: 'Педикюр',
      image_url:
        'https://images.unsplash.com/photo-1519014816548-bf5fe059798b?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 85,000₮',
    },
    {
      title: 'Энгийн педикюр',
      image_url:
        'https://images.unsplash.com/photo-1519014816548-bf5fe059798b?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 65,000₮',
    },
  ],

  HAIRTREATMENT_SERVICE: [
    {
      title: 'Хуйхны спа цэвэрлэгээ',
      image_url:
        'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 65,000₮-аас',
    },
    {
      title: 'Хуйхны спа цэвэрлэгээ /хүүхэд/',
      image_url:
        'https://images.unsplash.com/photo-1515377905703-c4788e51af15?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 50,000₮-аас',
    },
    {
      title: 'Эрчимжүүлсэн эмчилгээний тос /1 удаа/',
      image_url:
        'https://images.unsplash.com/photo-1487412720507-e7ab37603c6f?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 65,000₮-аас',
    },
    {
      title: 'Эрчимжүүлсэн эмчилгээний тос /курс/',
      image_url:
        'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 255,000₮-аас',
    },
    {
      title: 'Уураг /1 удаа/',
      image_url:
        'https://images.unsplash.com/photo-1519699047748-de8e457a634e?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 50,000₮-аас',
    },
    {
      title: 'Уураг /курс/',
      image_url:
        'https://images.unsplash.com/photo-1519699047748-de8e457a634e?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 250,000₮-аас',
    },
    {
      title: 'Тосон тэжээл /1 удаа/',
      image_url:
        'https://images.unsplash.com/photo-1521590832167-7bcbfaa6381f?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮-аас',
    },
    {
      title: 'Тосон тэжээл /курс/',
      image_url:
        'https://images.unsplash.com/photo-1521590832167-7bcbfaa6381f?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 150,000₮-аас',
    },
  ],

  PIERCING_SERVICE: [
    {
      title: 'Чих цоолох',
      image_url:
        'https://images.unsplash.com/photo-1589987607627-09c0b5f7fd3f?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 20,000₮',
    },
    {
      title: 'Хүйс цоолох',
      image_url:
        'https://images.unsplash.com/photo-1596944948860-67d8f0d2f30e?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 45,000₮',
    },
    {
      title: 'Хөмсөг цоолох',
      image_url:
        'https://images.unsplash.com/photo-1512496015851-a90fb38ba796?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮',
    },
    {
      title: 'Хамар цоолох',
      image_url:
        'https://images.unsplash.com/photo-1487412912498-0447578fcca8?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮',
    },
    {
      title: 'Хэл цоолох',
      image_url:
        'https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: тохиролцоно',
    },
    {
      title: 'Хацар цоолох',
      image_url:
        'https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: тохиролцоно',
    },
  ],

  REMOVAL_SERVICE: [
    {
      title: 'Үү ургацаг /1ш/',
      image_url:
        'https://images.unsplash.com/photo-1515377905703-c4788e51af15?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 15,000₮–85,000₮',
    },
    {
      title: 'Мэнгэ түүх /1ш/',
      image_url:
        'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?q=80&w=1200&auto=format&fit=crop',
      subtitle: 'Үнэ: 35,000₮–65,000₮',
    },
  ],
};

async function askGemini(userId, userMessage) {
  if (!GEMINI_API_KEY || !GEMINI_URL) return null;
  const now = Date.now();
  for (const [id, entry] of conversations) if (now - entry.updatedAt > 3600000) conversations.delete(id);
  const history = conversations.get(userId)?.history || [];
  // Keep complete user/model pairs; a failed request never adds an orphan user turn.
  const contents = [...history.slice(-8), { role: 'user', parts: [{ text: userMessage.slice(0, 2000) }] }];
  try {
    const data = await requestJson(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents,
        generationConfig: { maxOutputTokens: 400, temperature: 0.4 },
      }),
    });
    const text = data.candidates?.[0]?.content?.parts?.filter((part) => !part.thought && part.text).map((part) => part.text).join('')?.slice(0, 2000);
    if (!text) return null;
    if (!conversations.has(userId) && conversations.size >= 1000) conversations.delete(conversations.keys().next().value);
    conversations.set(userId, { history: [...contents, { role: 'model', parts: [{ text }] }], updatedAt: now });
    return text;
  } catch (e) {
    console.error('Gemini request failed:', e.message);
    return null;
  }
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(`Upstream API failed (${response.status}, code ${data.error?.code || 'unknown'}${data.error?.error_subcode ? ', subcode ' + data.error.error_subcode : ''})`);
  return data;
}

async function sendMessage(recipientId, messageBody) {
  if (!TOKEN) throw new Error('Messenger TOKEN is not configured');
  return requestJson(`https://graph.facebook.com/${GRAPH_API_VERSION}/me/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ recipient: { id: recipientId }, message: messageBody }),
  });
}

async function reply(id, text) {
  return sendMessage(id, { text });
}

async function sendMainMenu(id) {
  return sendMessage(id, {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: 'Сайн байна уу. Soyol Spa Salon-д тавтай морил. Та үйлчилгээ, үнэ, цаг захиалгын талаар асууж болно.',
        buttons: [
          { type: 'postback', title: 'Үйлчилгээ', payload: 'SERVICE' },
          { type: 'web_url', title: 'Цаг захиалах', url: BOOKING_URL, webview_height_ratio: 'full' },
          { type: 'postback', title: 'Холбоо барих', payload: 'CONTACT' },
        ],
      },
    },
  });
}

async function sendContactMenu(id) {
  return sendMessage(id, {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text: 'Холбоо барих',
        buttons: [
          { type: 'phone_number', title: 'Залгах', payload: '+97670599999' },
          { type: 'postback', title: 'Үндсэн цэс', payload: 'MAIN_MENU' },
        ],
      },
    },
  });
}

async function sendServiceCarousel(id) {
  const elements = SERVICE_MENU.map((item) => ({
    title: item.title,
    image_url: item.image_url,
    subtitle: item.subtitle,
    buttons: [{ type: 'postback', title: 'Дэлгэрэнгүй', payload: item.payload }],
  }));

  return sendMessage(id, {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'generic',
        elements,
      },
    },
  });
}

async function sendGenericBookingCarousel(id, items) {
  const elements = items.map((item) => ({
    title: item.title,
    image_url: item.image_url,
    subtitle: item.subtitle,
    buttons: [
      {
        type: 'web_url',
        title: 'Цаг авах',
        url: BOOKING_URL,
        webview_height_ratio: 'full',
      },
    ],
  }));

  return sendMessage(id, {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'generic',
        elements,
      },
    },
  });
}

const MENU_ACTIONS = [
  { type: 'postback', title: 'Үйлчилгээ', payload: 'SERVICE' },
  { type: 'web_url', title: 'Цаг захиалах', url: BOOKING_URL, webview_height_ratio: 'full' },
  { type: 'postback', title: 'Холбоо барих', payload: 'CONTACT' },
];
const profileUrl = `https://graph.facebook.com/${GRAPH_API_VERSION}/me/messenger_profile`;
const graphHeaders = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` });

function sameUrl(actual, expected) {
  try { return new URL(actual).href === new URL(expected).href; } catch { return false; }
}

async function getMessengerStatus() {
  if (!TOKEN) throw new Error('Messenger TOKEN is not configured');
  const page = await requestJson(`https://graph.facebook.com/${GRAPH_API_VERSION}/me?fields=id,name`, { headers: graphHeaders() });
  if (PAGE_ID && page.id !== PAGE_ID) throw new Error('TOKEN belongs to a different Page than PAGE_ID');
  const profile = await requestJson(profileUrl + '?fields=get_started,persistent_menu', { headers: graphHeaders() });
  const data = Object.assign({}, ...(profile.data || []));
  const menu = data.persistent_menu?.find((item) => item.locale === 'default');
  console.info('Messenger profile readback:', JSON.stringify({ get_started: data.get_started || null, persistent_menu: menu || null }));
  return {
    pageId: page.id,
    pageName: page.name,
    getStarted: data.get_started?.payload === 'GET_STARTED',
    persistentMenu: !!menu && menu.composer_input_disabled !== true && MENU_ACTIONS.every((expected, index) => {
      const actual = menu.call_to_actions?.[index];
      return actual?.type === expected.type && actual?.title === expected.title && (expected.url ? sameUrl(actual.url, expected.url) : actual.payload === expected.payload);
    }),
    bookingUrl: BOOKING_URL,
  };
}

async function setupMessengerProfile() {
  if (!TOKEN) throw new Error('Messenger TOKEN is not configured');
  // Check Page identity before changing its settings.
  const page = await requestJson(`https://graph.facebook.com/${GRAPH_API_VERSION}/me?fields=id,name`, { headers: graphHeaders() });
  if (PAGE_ID && page.id !== PAGE_ID) throw new Error('TOKEN belongs to a different Page than PAGE_ID');
  await requestJson(profileUrl, { method: 'POST', headers: graphHeaders(), body: JSON.stringify({ get_started: { payload: 'GET_STARTED' } }) });
  await requestJson(profileUrl, { method: 'POST', headers: graphHeaders(), body: JSON.stringify({ persistent_menu: [{ locale: 'default', composer_input_disabled: false, call_to_actions: MENU_ACTIONS }] }) });
  let status;
  for (let attempt = 0; attempt < 3; attempt++) {
    status = await getMessengerStatus();
    if (status.getStarted && status.persistentMenu) {
      console.info('Messenger menus verified: Get Started=true, persistent menu=true');
      return { ok: true, ...status };
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
  }
  throw new Error(`Meta profile verification failed: Get Started=${status.getStarted}, persistent menu=${status.persistentMenu}. Check Page permissions and app mode.`);
}

async function processEvent(event) {
  const id = event.sender?.id;
  const payload = event.postback?.payload || event.message?.quick_reply?.payload;
  const text = typeof event.message?.text === 'string' ? event.message.text.trim() : '';
  if (typeof id !== 'string' || event.message?.is_echo || id === PAGE_ID || (!payload && !text && !event.message?.attachments)) return;
  if (PAGE_ID && event.recipient?.id !== PAGE_ID) return;

  if (payload === 'GET_STARTED' || payload === 'MAIN_MENU') return sendMainMenu(id);
  if (payload === 'SERVICE') return sendServiceCarousel(id);
  if (payload === 'CONTACT') return sendContactMenu(id);
  if (Object.hasOwn(DETAIL_CAROUSELS, payload)) return sendGenericBookingCarousel(id, DETAIL_CAROUSELS[payload]);
  if (!text) return sendMainMenu(id);
  if (/цуц[а-яөүё]*|cancel/i.test(text)) return reply(id, `BoringWork-оос ирсэн баталгаажуулах и-мэйл дэх захиалга удирдах холбоосоор цуцална уу.. Лавлах: 7059-9999, 9119-1215.`);
  if (/захиал|цаг\s*(авах|авъя|авя|авмаар|авий|байна|захиалах)|\bbook(?:ing)?\b/i.test(text)) return reply(id, `Цаг захиалах: ${BOOKING_URL}`);
  if (/^(menu|цэс|эхлэх|start|get started)$/i.test(text)) return sendMainMenu(id);
  if (/^(үйлчилгээ|service)$/i.test(text)) return sendServiceCarousel(id);
  if (/^(холбоо барих|contact|утас|хаяг)$/i.test(text)) return reply(id, 'Хаяг: 3, 4-р хороолол, Ачлал их дэлгүүрийн замын эсрэг талд Soyol Spa Salon. Утас: 7059-9999, 9119-1215. Даваа-Баасан 09:00-21:00, Бямба-Ням 10:00-21:00.');
  const answer = await askGemini(id, text);
  if (answer) return reply(id, answer);
  return sendMainMenu(id);
}

async function handleEvent(event) {
  const id = event.sender?.id;
  if (!id || event.message?.is_echo || (!event.postback && !event.message)) return;
  const mid = event.message?.mid || event.postback?.mid;
  const key = mid ? `${id}:${mid}` : null;
  const now = Date.now();
  for (const [key, value] of processedEvents) if (value.expires <= now) processedEvents.delete(key);
  if (key && processedEvents.has(key)) return processedEvents.get(key).task;
  if (senderTasks.size >= 500) throw new Error('Webhook queue is full');
  const previous = senderTasks.get(id) || Promise.resolve();
  const task = previous.catch(() => {}).then(() => processEvent(event));
  senderTasks.set(id, task);
  if (key) {
    if (processedEvents.size >= 10000) processedEvents.delete(processedEvents.keys().next().value);
    processedEvents.set(key, { task, expires: now + 86400000 });
  }
  try { await task; } catch (error) {
    if (key) processedEvents.delete(key);
    throw error;
  } finally {
    if (senderTasks.get(id) === task) senderTasks.delete(id);
  }
}

app.get('/webhook', (req, res) => {
  if (
    VERIFY && req.query['hub.mode'] === 'subscribe' &&
    secretMatches(req.query['hub.verify_token'], VERIFY) && typeof req.query['hub.challenge'] === 'string'
  ) {
    return res.send(req.query['hub.challenge']);
  }
  res.sendStatus(403);
});

app.post('/webhook', async (req, res) => {
  if (!APP_SECRET) return res.status(503).json({ error: 'Webhook verification is not configured' });
  if (!validSignature(req.rawBody, req.get('x-hub-signature-256'), APP_SECRET)) return res.sendStatus(403);
  if (req.body?.object !== 'page') return res.sendStatus(404);
  if (!Array.isArray(req.body.entry) || req.body.entry.some((entry) => !entry || !Array.isArray(entry.messaging))) return res.sendStatus(400);
  let failed = false;
  for (const entry of req.body.entry) {
    for (const event of entry.messaging) {
      if (!event || typeof event !== 'object') continue;
      try { await handleEvent(event); } catch (error) {
        failed = true;
        console.error('Webhook event failed:', error.message);
      }
    }
  }
  return res.sendStatus(failed ? 500 : 200);
});

app.get(['/booking', '/booking.html'], (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.redirect(302, BOOKING_URL);
});

// Old clients must reload onto BoringWork rather than create a second set of appointments.
app.all(['/booking-submit', '/booking-unavailable'], (req, res) => {
  res.status(410).json({ code: 'BOOKING_MOVED', error: 'Цаг захиалга BoringWork руу шилжсэн.', bookingUrl: BOOKING_URL });
});

registerInfoRoutes(app);

app.get('/logo.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'logo.png'));
});

app.get('/cancel', (req, res) => {
  res.redirect(302, BOOKING_URL);
});
app.all(['/cancel-booking', '/stats', '/broadcast', '/info-admin', '/info-admin-save'], (req, res) => {
  res.status(410).json({ code: 'LEGACY_SYSTEM_REMOVED', bookingUrl: BOOKING_URL });
});

app.get('/admin', (req, res) => {
  res.send(`<!doctype html><html lang="mn"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Soyol Messenger тохиргоо</title>
  <style>body{font:16px system-ui;max-width:560px;margin:60px auto;padding:24px;color:#241b2f}input,button{box-sizing:border-box;width:100%;padding:14px;margin:8px 0;font:inherit}button{background:#6b2180;color:white;border:0;border-radius:8px;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
  <h1>Messenger цэс</h1><p>Get Started болон үндсэн цэсийг Meta дээр бүртгэж, хадгалагдсан эсэхийг шалгана.</p>
  <label for="secret">Admin password</label><input id="secret" type="password" autocomplete="current-password">
  <button id="check">Тохиргоо шалгах</button><button id="sync">Get Started / цэс шинэчлэх</button><pre id="result" role="status"></pre>
  <p>Шинэ харилцан яриагаар Get Started-ийг шалгана. Meta App нь Live горимтой, pages_messaging эрхтэй байх шаардлагатай.</p>
  <script>
  async function run(sync){
    const output=document.getElementById('result');
    const buttons=[document.getElementById('check'),document.getElementById('sync')];
    buttons.forEach(b=>b.disabled=true);output.textContent='Шалгаж байна…';
    try{
      const response=await fetch(sync?'/setup':'/messenger-status',{method:sync?'POST':'GET',headers:{Authorization:'Bearer '+document.getElementById('secret').value}});
      const data=await response.json();output.textContent=JSON.stringify(data,null,2);
    }catch(error){output.textContent='Сүлжээний алдаа. Дахин оролдоно уу.';}finally{buttons.forEach(b=>b.disabled=false);}
  }
  document.getElementById('check').onclick=()=>run(false);document.getElementById('sync').onclick=()=>run(true);
  </script></html>`);
});

function requireAdmin(req, res, next) {
  if (!secretMatches(req.get('authorization')?.replace(/^Bearer /, ''), ADMIN_SECRET)) return res.status(401).json({ error: 'Unauthorized' });
  next();
}
app.get('/messenger-status', requireAdmin, async (req, res) => {
  try { res.json(await getMessengerStatus()); } catch (error) { res.status(502).json({ error: error.message }); }
});

// Re-register the menu with authenticated POST /setup.
app.post('/setup', requireAdmin, async (req, res) => {
  try { res.json(await setupMessengerProfile()); } catch (error) { res.status(502).json({ error: error.message }); }
});

app.get('/', (req, res) => {
  res.send('Bot is running');
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error('Request failed:', error.type || error.name);
  const status = error.status === 413 ? 413 : error instanceof SyntaxError ? 400 : 500;
  res.status(status).json({ error: status === 400 ? 'Invalid request body' : status === 413 ? 'Request too large' : 'Request failed' });
});

async function start() {
  const port = process.env.PORT || 10000;
  if (!ADMIN_SECRET) console.warn('Admin routes disabled: ADMIN_SECRET missing');
  if (!APP_SECRET) console.warn('Webhook disabled: APP_SECRET missing');
  const server = app.listen(port, () => console.log(`Server running on port ${port}`));
  if (TOKEN) setupMessengerProfile().catch((error) => console.error('Messenger menu setup failed:', error.message));
  return server;
}

if (require.main === module) start().catch((error) => { console.error('Startup failed:', error.message); process.exitCode = 1; });

module.exports = { app, start, handleEvent, askGemini, sendMessage, setupMessengerProfile, getMessengerStatus, conversations, processedEvents };
