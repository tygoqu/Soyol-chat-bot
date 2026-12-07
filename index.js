const express = require('express');
const path = require('path');
const { BOOKING_URL, BASE_URL } = require('./config');
const { secretMatches, validSignature, escapeHtml, rateLimit } = require('./security');
const { registerInfoRoutes } = require('./infoRoutes');

const app = express();

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'no-referrer');
  if (/^\/(admin|stats|broadcast|setup|info-admin|cancel)/.test(req.path)) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '64kb', verify: (req, res, buffer) => { req.rawBody = buffer; } }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
const adminLimit = rateLimit();
app.use(['/stats', '/broadcast', '/setup', '/info-admin', '/info-admin-save', '/cancel-booking'], adminLimit);

const TOKEN = process.env.TOKEN || '';
const VERIFY = process.env.VERIFY_TOKEN || '';
const PAGE_ID = process.env.PAGE_ID || '';
const ADMIN_SECRET = process.env.ADMIN_SECRET || '';
const APP_SECRET = process.env.APP_SECRET || '';
const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || 'v25.0';

const SHEET_ID =
  process.env.SHEET_ID || '1-Dqv0Jj9BCKMZc2RXaT6VC0_xwiAmz9gje3vpMKf2Yo';
const SUBSCRIBERS_SHEET = process.env.SUBSCRIBERS_SHEET || 'Sheet1';
const BOOKINGS_SHEET = process.env.BOOKINGS_SHEET || 'Sheet2';
const CREDENTIALS_PATH =
  process.env.GOOGLE_APPLICATION_CREDENTIALS || '/etc/secrets/credentials.json';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_URL = GEMINI_API_KEY
  ? `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`
  : '';

const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM = process.env.SMTP_FROM || SMTP_USER;

// SMTP Timeout тохиргоог энд нэмж өгөв
const mailer =
  SMTP_HOST && SMTP_USER && SMTP_PASS
    ? require('nodemailer').createTransport({
        host: SMTP_HOST,
        port: SMTP_PORT,
        secure: SMTP_PORT === 465,
        auth: {
          user: SMTP_USER,
          pass: SMTP_PASS,
        },
        connectionTimeout: 10000, // 10 секунд
        greetingTimeout: 10000,
        socketTimeout: 15000,
      })
    : null;

const conversations = new Map();
const processedEvents = new Map();
const senderTasks = new Map();
let subscribers = new Set();

const SYSTEM_PROMPT = `Та Soyol Spa Salon-ын AI туслах юм. Зөвхөн Монгол хэлээр хариулна. Хариулт богино, ойлгомжтой, 2-4 өгүүлбэртэй байна. Emoji бүү ашигла.

Салоны тухай асуултад зөвхөн доорх мэдээлэлд тулгуурлан хариул.
Хэрэв хэрэглэгч цаг захиалахыг хүсвэл энэ холбоосыг өг: ${BOOKING_URL}
Хэрэв хэрэглэгч захиалга цуцлахыг хүсвэл BoringWork баталгаажуулах и-мэйл дэх захиалга удирдах холбоосыг ашиглахыг зөвлө. Хуучин захиалгад: ${BASE_URL}/cancel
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

function getSheets() {
  const { google } = require('googleapis');
  const auth = new google.auth.GoogleAuth({
    keyFile: CREDENTIALS_PATH,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  return google.sheets({
    version: 'v4',
    auth,
  });
}

async function ensureSheetExists(sheetTitle) {
  const sheets = getSheets();
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });

  const titles = new Set(
    (meta.data.sheets || [])
      .map((s) => s.properties?.title)
      .filter(Boolean)
  );

  if (!titles.has(sheetTitle)) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: {
        requests: [{ addSheet: { properties: { title: sheetTitle } } }],
      },
    });
  }
}

async function ensureSubscriberHeaders() {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SHEET_ID,
    range: `${SUBSCRIBERS_SHEET}!A1:B1`,
  });

  const row = res.data.values?.[0] || [];
  if (row.length === 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: SHEET_ID,
      range: `${SUBSCRIBERS_SHEET}!A1:B1`,
      valueInputOption: 'RAW',
      requestBody: {
        values: [['subscriber_id', 'date_added']],
      },
    });
  }
}

async function initializeSheets() {
  await ensureSheetExists(SUBSCRIBERS_SHEET);
  await ensureSubscriberHeaders();
}

async function loadSubscribers() {
  try {
    const sheets = getSheets();
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: SHEET_ID,
      range: `${SUBSCRIBERS_SHEET}!A:A`,
    });

    const rows = res.data.values || [];
    return new Set(
      rows
        .map((r) => (r[0] || '').trim())
        .filter((v) => v && v !== 'subscriber_id')
    );
  } catch (e) {
    console.error('Failed to load subscribers:', e.message);
    return new Set();
  }
}

async function addSubscriber(id) {
  try {
    const sheets = getSheets();
    await sheets.spreadsheets.values.append({
      spreadsheetId: SHEET_ID,
      range: `${SUBSCRIBERS_SHEET}!A:B`,
      valueInputOption: 'RAW',
      requestBody: {
        values: [[id, new Date().toISOString()]],
      },
    });
  } catch (e) {
    console.error('Failed to add subscriber:', e.message);
  }
}

async function cancelBookingById(bookingId, verifier) {
  const sheets = getSheets();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: SHEET_ID,
    range: `${BOOKINGS_SHEET}!A:M`,
  });

  const rows = res.data.values || [];
  let rowIndex = -1;
  let email = '';
  let customerName = '';

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const rowBookingId = (row[0] || '').trim();
    const rowPhone = (row[3] || '').trim();
    const rowEmail = (row[4] || '').trim().toLowerCase();
    const rowStatus = (row[10] || '').trim().toLowerCase();

    if (
      rowBookingId === bookingId &&
      (rowPhone === verifier || rowEmail === String(verifier).trim().toLowerCase())
    ) {
      rowIndex = i + 1;
      email = row[4] || '';
      customerName = row[2] || '';
      if (rowStatus === 'cancelled') {
        return { alreadyCancelled: true };
      }
      break;
    }
  }

  if (rowIndex === -1) return { notFound: true };

  await sheets.spreadsheets.values.update({
    spreadsheetId: SHEET_ID,
    range: `${BOOKINGS_SHEET}!K${rowIndex}`,
    valueInputOption: 'RAW',
    requestBody: {
      values: [['cancelled']],
    },
  });

  return { ok: true, email, customerName };
}

async function sendCancellationEmail({ email, bookingId, customerName }) {
  if (!mailer || !email) {
    return { ok: false, reason: 'mailer_not_configured' };
  }

  try {
    const html = `
      <div style="font-family:Arial,sans-serif;line-height:1.6;color:#222">
        <h2 style="margin-bottom:8px;">Soyol Spa Salon</h2>
        <p>${escapeHtml(customerName || 'Хэрэглэгч')} таны захиалга цуцлагдлаа.</p>
        <p><strong>Booking ID:</strong> ${escapeHtml(bookingId)}</p>
        <p>Хэрэв алдаа гарсан бол 7059-9999, 9119-1215 дугаараар холбогдоно уу.</p>
      </div>
    `;

    await mailer.sendMail({
      from: SMTP_FROM,
      to: email,
      subject: `Soyol Spa Salon - Захиалга цуцлагдлаа (${bookingId})`,
      html,
    });

    return { ok: true };
  } catch (e) {
    console.error('Cancellation email failed:', e.message);
    return { ok: false, reason: e.message };
  }
}

async function verifyMailer() {
  if (!mailer) {
    console.log('SMTP is not configured. Confirmation emails are disabled.');
    return;
  }

  try {
    await mailer.verify();
    console.log('SMTP ready');
  } catch (e) {
    console.error('SMTP verify failed:', e.message);
  }
}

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
  if (!response.ok || data.error) throw new Error(`Upstream API failed (${response.status}, code ${data.error?.code || 'unknown'})`);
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

async function broadcastToAll(message) {
  const results = [];

  for (const subId of subscribers) {
    try {
      const r = await sendMessage(subId, { text: message });
      results.push({ id: subId, result: r });
    } catch (e) {
      results.push({ id: subId, error: e.message });
    }
  }

  return results;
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

async function setupMessengerProfile() {
  if (!TOKEN) throw new Error('Messenger TOKEN is not configured');
  const body = {
    get_started: {
      payload: 'GET_STARTED',
    },
    persistent_menu: [
      {
        locale: 'default',
        composer_input_disabled: false,
        call_to_actions: [
          {
            type: 'postback',
            title: 'Үйлчилгээ',
            payload: 'SERVICE',
          },
          {
            type: 'web_url',
            title: 'Цаг захиалах',
            url: BOOKING_URL,
            webview_height_ratio: 'full',
          },
          {
            type: 'postback',
            title: 'Холбоо барих',
            payload: 'CONTACT',
          },
        ],
      },
    ],
  };

  return requestJson(`https://graph.facebook.com/${GRAPH_API_VERSION}/me/messenger_profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
}

async function processEvent(event) {
  const id = event.sender?.id;
  const payload = event.postback?.payload || event.message?.quick_reply?.payload;
  const text = typeof event.message?.text === 'string' ? event.message.text.trim() : '';
  if (typeof id !== 'string' || event.message?.is_echo || id === PAGE_ID || (!payload && !text && !event.message?.attachments)) return;
  if (PAGE_ID && event.recipient?.id !== PAGE_ID) return;

  if (!subscribers.has(id)) {
    subscribers.add(id);
    await addSubscriber(id);
  }

  if (payload === 'GET_STARTED' || payload === 'MAIN_MENU') return sendMainMenu(id);
  if (payload === 'SERVICE') return sendServiceCarousel(id);
  if (payload === 'CONTACT') return sendContactMenu(id);
  if (Object.hasOwn(DETAIL_CAROUSELS, payload)) return sendGenericBookingCarousel(id, DETAIL_CAROUSELS[payload]);
  if (!text) return sendMainMenu(id);
  if (/цуц[а-яөүё]*|cancel/i.test(text)) return reply(id, `BoringWork-оос ирсэн баталгаажуулах и-мэйл дэх захиалга удирдах холбоосоор цуцална уу. Хуучин захиалгад: ${BASE_URL}/cancel. Лавлах: 7059-9999, 9119-1215.`);
  if (/захиал|цаг\s*(авах|авъя|авя|авмаар|авий|байна|захиалах)|\bbook(?:ing)?\b/i.test(text)) return reply(id, `Цаг захиалах: ${BOOKING_URL}`);
  if (/^(үйлчилгээ|service|menu|цэс)$/i.test(text)) return sendServiceCarousel(id);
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

registerInfoRoutes(app, ADMIN_SECRET);

app.get('/logo.png', (req, res) => {
  res.sendFile(path.join(__dirname, 'logo.png'));
});

app.get('/cancel', (req, res) => {
  const bookingId = String(req.query.bookingId || '').trim();

  res.send(`<!DOCTYPE html>
<html lang="mn">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Захиалга цуцлах</title>
  <style>
    body {
      font-family: Arial, sans-serif;
      background: #f7f3f8;
      color: #241b2f;
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 480px;
      background: #fff;
      border: 1px solid #eadff0;
      border-radius: 18px;
      padding: 26px;
      box-shadow: 0 18px 48px rgba(79,32,104,0.10);
    }
    h1 { margin: 0 0 10px; font-size: 28px; }
    p { color: #6f6480; line-height: 1.6; }
    label {
      display: block;
      margin-top: 14px;
      margin-bottom: 8px;
      font-size: 13px;
      font-weight: 700;
    }
    input, button {
      width: 100%;
      padding: 12px 14px;
      border-radius: 12px;
      font: inherit;
      box-sizing: border-box;
    }
    input {
      border: 1px solid #d9cbe4;
    }
    button {
      margin-top: 16px;
      border: 0;
      background: #7b2d8b;
      color: #fff;
      font-weight: 700;
      cursor: pointer;
    }
    .result {
      margin-top: 14px;
      font-size: 14px;
      font-weight: 700;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>Захиалга цуцлах</h1>
    <p>Booking ID болон утас эсвэл и-мэйлээ оруулж цуцална уу.</p>

    <label>Booking ID</label>
    <input id="bookingId" value="${escapeHtml(bookingId)}" />

    <label>Утас эсвэл И-мэйл</label>
    <input id="verifier" placeholder="Утас эсвэл и-мэйл" />

    <button onclick="cancelBooking()">Цуцлах</button>
    <div class="result" id="result"></div>
  </div>

  <script>
    async function cancelBooking() {
      const bookingId = document.getElementById('bookingId').value.trim();
      const verifier = document.getElementById('verifier').value.trim();
      const result = document.getElementById('result');
      result.textContent = '';

      const r = await fetch('/cancel-booking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId, verifier })
      });

      const data = await r.json();
      result.textContent = data.message || 'Алдаа гарлаа.';
      result.style.color = r.ok ? '#23956f' : '#d64545';
    }
  </script>
</body>
</html>`);
});

app.post('/cancel-booking', async (req, res) => {
  try {
    const bookingId = String(req.body?.bookingId || '').trim();
    const verifier = String(req.body?.verifier || '').trim();

    if (!/^BK-[A-Z0-9-]{1,64}$/i.test(bookingId) || !verifier || verifier.length > 254) {
      return res.status(400).json({
        message: 'Booking ID болон утас эсвэл и-мэйл шаардлагатай.',
      });
    }

    const result = await cancelBookingById(bookingId, verifier);

    if (result.notFound) {
      return res.status(404).json({ message: 'Захиалга олдсонгүй.' });
    }

    if (result.alreadyCancelled) {
      return res.status(200).json({
        message: 'Энэ захиалга өмнө нь цуцлагдсан байна.',
      });
    }

    const emailResult = await sendCancellationEmail({
      email: result.email,
      bookingId,
      customerName: result.customerName,
    });

    return res.json({
      message: emailResult.ok
        ? 'Захиалга амжилттай цуцлагдлаа.'
        : 'Захиалга амжилттай цуцлагдлаа. Гэхдээ цуцлалтын и-мэйл илгээгдсэнгүй.',
    });
  } catch (e) {
    console.error('Cancel booking error:', e.message);
    return res.status(500).json({ message: 'Цуцлах үед алдаа гарлаа.' });
  }
});

app.post('/broadcast', async (req, res) => {
  const secret = req.get('authorization')?.replace(/^Bearer /, '') || req.body?.secret;
  const message = req.body?.message;

  if (!secretMatches(secret, ADMIN_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (typeof message !== 'string' || !message.trim() || message.length > 2000) {
    return res.status(400).json({ error: 'Message is empty' });
  }

  if (subscribers.size === 0) {
    return res.json({ sent: 0, message: 'No subscribers yet' });
  }

  const results = await broadcastToAll(String(message).trim());
  const sent = results.filter((r) => !r.error).length;

  return res.json({
    sent,
    total: subscribers.size,
    results,
  });
});

app.get('/stats', (req, res) => {
  const secret = req.get('authorization')?.replace(/^Bearer /, '') || req.query.secret;

  if (!secretMatches(secret, ADMIN_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  return res.json({ subscribers: subscribers.size });
});

app.get('/admin', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="mn">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Broadcast</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Arial, sans-serif;
      background: #f7f3f8;
      color: #241b2f;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
    }
    .card {
      width: 100%;
      max-width: 560px;
      background: #fff;
      border: 1px solid #eadff0;
      border-radius: 18px;
      box-shadow: 0 18px 48px rgba(79, 32, 104, 0.10);
      padding: 28px;
    }
    .brand {
      text-align: center;
      margin-bottom: 22px;
    }
    .brand img {
      width: 96px;
      height: 96px;
      object-fit: contain;
      display: block;
      margin: 0 auto;
    }
    .stats {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 14px 16px;
      background: #6f3f89;
      color: #fff;
      border-radius: 14px;
      margin-bottom: 18px;
    }
    .stats strong {
      font-size: 26px;
    }
    label {
      display: block;
      margin: 12px 0 8px;
      font-size: 13px;
      font-weight: 700;
    }
    input, textarea, button {
      width: 100%;
      border-radius: 12px;
      font: inherit;
    }
    input, textarea {
      border: 1px solid #d9cbe4;
      padding: 12px 14px;
      background: #fff;
    }
    textarea {
      min-height: 140px;
      resize: vertical;
    }
    button {
      border: 0;
      padding: 13px 16px;
      margin-top: 14px;
      background: #7b2d8b;
      color: #fff;
      font-weight: 700;
      cursor: pointer;
    }
    button:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .hidden {
      display: none;
    }
    .note, .toast {
      font-size: 13px;
      color: #7d6c8e;
      margin-top: 10px;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <img src="/logo.png" alt="logo">
    </div>

    <div id="loginSection">
      <label for="secretInput">Admin password</label>
      <input id="secretInput" type="password" placeholder="Password оруулна уу">
      <button onclick="doLogin()">Нэвтрэх</button>
      <div class="toast" id="loginToast"></div>
    </div>

    <div id="broadcastSection" class="hidden">
      <div class="stats">
        <span>Нийт subscriber</span>
        <strong id="subCount">0</strong>
      </div>

      <label for="msgInput">Broadcast message</label>
      <textarea id="msgInput" placeholder="Илгээх мессежээ бичнэ үү"></textarea>
      <button id="sendBtn" onclick="sendBroadcast()">Бүх subscriber-т илгээх</button>

      <div class="note">Энэ нь одоогийн subscriber жагсаалт руу нэг дор илгээнэ.</div>
      <div class="toast" id="broadcastToast"></div>
    </div>
  </div>

  <script>
    let secret = '';

    async function doLogin() {
      const input = document.getElementById('secretInput');
      const toast = document.getElementById('loginToast');
      secret = input.value.trim();
      toast.textContent = '';

      if (!secret) {
        toast.textContent = 'Password оруулна уу.';
        return;
      }

      const r = await fetch('/stats', { headers: { Authorization: 'Bearer ' + secret } });
      const data = await r.json();

      if (!r.ok) {
        toast.textContent = data.error || 'Нэвтрэх үед алдаа гарлаа.';
        return;
      }

      document.getElementById('subCount').textContent = data.subscribers || 0;
      document.getElementById('loginSection').classList.add('hidden');
      document.getElementById('broadcastSection').classList.remove('hidden');
    }

    async function sendBroadcast() {
      const btn = document.getElementById('sendBtn');
      const toast = document.getElementById('broadcastToast');
      const message = document.getElementById('msgInput').value.trim();
      toast.textContent = '';

      if (!message) {
        toast.textContent = 'Мессеж хоосон байна.';
        return;
      }

      btn.disabled = true;

      try {
        const r = await fetch('/broadcast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ secret, message })
        });

        const data = await r.json();

        if (!r.ok) {
          toast.textContent = data.error || 'Илгээх үед алдаа гарлаа.';
        } else {
          toast.textContent = String(data.sent) + ' subscriber руу амжилттай илгээлээ.';
          document.getElementById('msgInput').value = '';
        }
      } catch (e) {
        toast.textContent = 'Сүлжээний алдаа гарлаа.';
      } finally {
        btn.disabled = false;
      }
    }

    document.addEventListener('DOMContentLoaded', function () {
      document.getElementById('secretInput').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') doLogin();
      });
    });
  </script>
</body>
</html>`);
});

// Re-register the menu with authenticated POST /setup.
app.post('/setup', async (req, res) => {
  if (!secretMatches(req.get('authorization')?.replace(/^Bearer /, '') || req.body?.secret, ADMIN_SECRET)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  await setupMessengerProfile();
  res.json({ ok: true, message: 'Messenger menu updated.' });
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
  try {
    await initializeSheets();
    subscribers = await loadSubscribers();
    console.log(`Loaded ${subscribers.size} subscribers`);
  } catch (error) { console.error('Subscriber initialization failed:', error.message); }
  await verifyMailer();
  const server = app.listen(port, () => console.log(`Server running on port ${port}`));
  if (TOKEN) setupMessengerProfile().catch((error) => console.error('Messenger menu setup failed:', error.message));
  return server;
}

if (require.main === module) start().catch((error) => { console.error('Startup failed:', error.message); process.exitCode = 1; });

module.exports = { app, start, handleEvent, askGemini, sendMessage, setupMessengerProfile, conversations, processedEvents };
