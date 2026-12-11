// DEMO shop: print a top-up code, like a kiosk receipt. The server must be running.
//   npm run kod -- 10          one 10 KM code
//   npm run kod -- 20 3        three 20 KM codes
const amount = Number(process.argv[2] ?? 10);
const count = Number(process.argv[3] ?? 1);
const base = process.env.API_URL || `http://localhost:${process.env.PORT || 8080}`;

for (let i = 0; i < count; i++) {
  const res = await fetch(`${base}/api/demo/vouchers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount }),
  });
  const body = await res.json();
  if (!res.ok) {
    console.error(`Kod üretilemedi (${body.error}). Geçerli tutarlar: 5, 10, 20, 50 KM.`);
    process.exit(1);
  }
  console.log(`${body.code}   ${body.amount} KM  (DEMO)`);
}
