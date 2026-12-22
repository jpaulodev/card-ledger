import { runChaos } from './chaos.js';
import { formatCents } from './money.js';
import { forgetSent } from './send.js';
import { $, attempt, el, loadCompanies, refresh, setOpenPurchase } from './view.js';

$('#chaos').addEventListener('click', async () => {
  $('#chaos').disabled = true;
  await attempt(chaos);
  $('#chaos').disabled = false;
});

async function chaos() {
  const cells = new Map();
  let answered = 0;
  let total = 0;
  $('#verdict').hidden = true;
  const result = await runChaos({
    onStart: ({ purchases, deliveries }, companyId) => {
      total = deliveries.length;
      for (const purchase of purchases) cells.set(purchase, el('span'));
      $('#cells').replaceChildren(...cells.values());
      forgetSent();
      setOpenPurchase(null);
      attempt(() => loadCompanies(companyId));
    },
    onDelivery: ({ network_transaction_id: purchase }, status) => {
      answered += 1;
      cells.get(purchase).classList.add(status);
      $('#progress').textContent = `${answered} of ${total} deliveries answered`;
    },
  });
  await refresh();
  showVerdict(result);
}

function showVerdict({ expected, actual, invariantsHold }) {
  const rows = [
    ['Available', formatCents(expected.available_cents), formatCents(actual.available_cents)],
    ['Pending', formatCents(expected.pending_cents), formatCents(actual.pending_cents)],
    ['Posted', formatCents(expected.posted_cents), formatCents(actual.posted_cents)],
    ['Duplicates', String(expected.duplicates), String(actual.duplicates)],
    ['Invariants', 'hold', invariantsHold ? 'hold' : 'broken'],
  ];
  const passed = rows.every(([, wanted, got]) => wanted === got);
  $('#verdict tbody').replaceChildren(
    ...rows.map(([name, wanted, got]) =>
      el(
        'tr',
        wanted === got ? '' : 'bad',
        el('th', '', name),
        el('td', '', wanted),
        el('td', '', got),
      ),
    ),
  );
  $('#verdict').hidden = false;
  $('#progress').textContent = passed
    ? 'Pass: every cent is where it should be'
    : 'Fail: see below';
  $('#progress').className = passed ? 'good' : 'bad';
}
