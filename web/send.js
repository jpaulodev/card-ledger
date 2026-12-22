import { sendEvent } from './api.js';
import { formatCents, parseDollars } from './money.js';
import { $, attempt, companySelect, refresh, sentence, setOpenPurchase } from './view.js';

const form = $('#send');

let lastEvent = null;
let hotel = null;

async function send(event) {
  const status = await sendEvent(event);
  lastEvent = event;
  $('#resend').disabled = false;
  const what = `${sentence(event.type)} of ${formatCents(event.amount_cents)}`;
  $('#answer').textContent =
    status === 'applied' ? `${what}: applied` : `${what}: duplicate, no money moved`;
  $('#answer').className = status;
  setOpenPurchase(event.network_transaction_id);
  await refresh();
}

function newEvent(type, amountCents, purchase, eventId = crypto.randomUUID()) {
  return {
    event_id: eventId,
    type,
    network_transaction_id: purchase,
    company_id: companySelect.value,
    amount_cents: amountCents,
    currency: 'USD',
    occurred_at: new Date().toISOString(),
  };
}

const HOTEL_STEPS = {
  capture: async () => {
    const purchase = `hotel-${crypto.randomUUID().slice(0, 4)}`;
    const capture = newEvent('capture', 24_000, purchase);
    await send(capture);
    hotel = { purchase, capture };
  },
  authorization: () => send(newEvent('authorization', 30_000, hotel.purchase)),
  'capture-again': () => send(hotel.capture),
};

/** The hotel and the last event belong to the company they were sent to. */
export function forgetSent() {
  hotel = null;
  lastEvent = null;
  $('#resend').disabled = true;
  $('#answer').textContent = '';
  for (const step of ['authorization', 'capture-again']) $(`[data-hotel=${step}]`).disabled = true;
}

for (const button of document.querySelectorAll('[data-hotel]')) {
  button.addEventListener('click', () =>
    attempt(async () => {
      await HOTEL_STEPS[button.dataset.hotel]();
      for (const step of document.querySelectorAll('[data-hotel]')) step.disabled = false;
    }),
  );
}

form.elements.type.addEventListener('change', () => {
  $('#final-field').hidden = form.elements.type.value !== 'capture';
});

form.addEventListener('submit', (submission) => {
  submission.preventDefault();
  attempt(async () => {
    const { type, amount, purchase, final } = form.elements;
    const cents = parseDollars(amount.value);
    if (cents === null) throw new Error('Enter an amount above zero, such as 24.50.');
    const event = newEvent(type.value, cents, purchase.value);
    await send(type.value === 'capture' ? { ...event, final: final.checked } : event);
  });
});

$('#resend').addEventListener('click', () => attempt(() => send(lastEvent)));
