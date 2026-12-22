import * as api from './api.js';
import { formatCents } from './money.js';

export const $ = (selector) => document.querySelector(selector);
export const companySelect = $('#company');

let openPurchase = null;

/** Which purchase shows its events and transfers after the next refresh; null for none. */
export function setOpenPurchase(id) {
  openPurchase = id;
}

/** Builds an element from text and other elements, so API data is never parsed as HTML. */
export function el(tag, className, ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

/** Runs an action and shows its error on the page. */
export async function attempt(action) {
  $('#error').hidden = true;
  try {
    await action();
  } catch (error) {
    $('#error').textContent = error.message;
    $('#error').hidden = false;
  }
}

export async function loadCompanies(selectedId = companySelect.value) {
  const companies = await api.listCompanies();
  companySelect.replaceChildren(...companies.map(({ id, name }) => new Option(name, id)));
  if (companies.some(({ id }) => id === selectedId)) companySelect.value = selectedId;
}

export async function addCompany() {
  const { id } = await api.createCompany(`Acme ${companySelect.length + 1}`, 100_000);
  await loadCompanies(id);
}

export async function refresh() {
  const companyId = companySelect.value;
  const [balance, purchases, invariants] = await Promise.all([
    api.readBalance(companyId),
    api.listPurchases(companyId),
    api.readInvariants(),
  ]);
  // The user may have picked another company while these were loading.
  if (companyId !== companySelect.value) return;
  showBalance(balance);
  $('#invariants').textContent = invariants.ok ? 'All invariants hold' : 'An invariant is broken';
  $('#invariants').className = invariants.ok ? 'good' : 'bad';
  $('#no-purchases').hidden = purchases.length > 0;
  $('#purchases').replaceChildren(...purchases.map(purchaseItem));
}

function showBalance(balance) {
  for (const name of ['available', 'pending', 'posted']) {
    const cents = balance[`${name}_cents`];
    $(`#${name}`).textContent = formatCents(cents);
    $(`#bar .${name}`).style.flexGrow = Math.max(0, cents);
  }
}

function purchaseItem({ network_transaction_id: id, position, anomalies, event_count: count }) {
  const item = el('li');
  const amounts = [
    position.hold_cents > 0 && el('span', 'hold', `${formatCents(position.hold_cents)} on hold`),
    position.posted_cents > 0 && el('span', '', `${formatCents(position.posted_cents)} posted`),
    position.hold_cents + position.posted_cents === 0 && el('span', 'muted', 'No money held'),
  ].filter(Boolean);
  const button = el(
    'button',
    'purchase',
    el('span', 'id', id),
    el('span', 'muted', count === 1 ? '1 event' : `${count} events`),
    el('span', 'flags', anomalies.map(sentence).join(', ')),
    el('span', 'amounts', ...amounts),
  );
  button.type = 'button';
  button.setAttribute('aria-expanded', String(id === openPurchase));
  button.addEventListener('click', () => {
    openPurchase = id === openPurchase ? null : id;
    attempt(refresh);
  });
  item.append(button);
  if (id === openPurchase)
    attempt(async () => item.append(purchaseDetail(await api.readPurchase(id))));
  return item;
}

function purchaseDetail({ events, transfers }) {
  const list = (title, rows, empty) =>
    el(
      'div',
      '',
      el('h3', '', title),
      rows.length > 0 ? el('ol', '', ...rows) : el('p', '', empty),
    );
  const row = (text, cents) =>
    el('li', '', el('span', '', text), el('span', '', formatCents(cents)));
  return el(
    'div',
    'detail',
    list(
      'What the network said',
      events.map((event) => row(sentence(event.type), event.amount_cents)),
    ),
    list(
      'What the ledger moved',
      transfers.map(({ from, to, amount_cents }) => row(`${from} → ${to}`, amount_cents)),
      'Nothing',
    ),
  );
}

/** MISSING_AUTHORIZATION → Missing authorization */
export function sentence(code) {
  const text = code.toLowerCase().replaceAll('_', ' ');
  return text[0].toUpperCase() + text.slice(1);
}
