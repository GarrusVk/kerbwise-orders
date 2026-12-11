const crypto = require('crypto')
const [, , orderId, amount, type = 'payment.succeeded', age = '0'] = process.argv
const t = Math.floor(Date.now() / 1000) - Number(age)
const raw = JSON.stringify({
  id: process.env.EVT || 'evt_' + Date.now(), type, created: t,
  data: { orderRef: String(orderId), amount: Number(amount), currency: 'GBP' },
})
const sig = crypto.createHmac('sha256', process.env.SECRET || 'whsec_challenge_secret').update(t + '.' + raw).digest('hex')
fetch('http://localhost:3000/webhooks/payments', {
  method: 'POST', headers: { 'brindlepay-signature': `t=${t},v1=${sig}` }, body: raw,
}).then(async (r) => console.log(r.status, await r.text()))