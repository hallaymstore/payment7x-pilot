# Payment7x — yopiq to‘lov sinovi

Bu ochiq kod **real to‘lov qabul qilmaydi**. Telegram bot ishlatilsa, faqat ruxsat berilgan sinovchi bilan shaxsiy chatda javob beradi. Karta raqami, Telegram kodi yoki paroli so‘ralmaydi. Hech qanday haqiqiy hisobga ulanish bu repo ichiga kiritilmagan.

- Node 22.13 yoki undan yangi versiyada test: `npm test`.
- Alohida mahalliy do‘kon demosini ochish: `npm run demo`, so‘ng `http://127.0.0.1:8787/`. Bu demo Factory’ning tashqi yo‘liga chiqarilmaydi.
- Factory entrypoint: `node server.js`. Telegram bot bo‘limiga kerakli maxfiy parametrlar: `PAYMENT7X_BOT_TOKEN`, `PAYMENT7X_WEBHOOK_SECRET`, `PAYMENT7X_TESTER_IDS`. Ular bo‘lmasa `/health` sozlanmagan holatni ko‘rsatadi va webhook xabar qabul qilmaydi.
- Haqiqiy provayder va to‘lov ishga tushirilmagan. Sinov ogohlantirishi va uzilishdan keyingi qayta tekshirish faqat mahalliy demo.
