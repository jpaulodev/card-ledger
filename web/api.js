/** Calls the ledger's public API and returns the body, or throws an Error fit to show. */
async function call(path, body) {
  const response = await fetch(
    path,
    body && {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  ).catch(() => {
    throw new Error('The server did not answer. Is it still running?');
  });
  const answer = await response.json();
  if (!response.ok)
    throw new Error(`The ledger refused this (${response.status} ${answer.error}).`);
  return answer;
}

const company = (id) => `/companies/${encodeURIComponent(id)}`;

export const listCompanies = async () => (await call('/companies')).companies;
export const createCompany = (name, fundingCents) =>
  call('/companies', { name, initial_funding_cents: fundingCents });
export const readBalance = (companyId) => call(`${company(companyId)}/balance`);
export const listPurchases = async (companyId) =>
  (await call(`${company(companyId)}/transactions`)).transactions;
export const readPurchase = (id) => call(`/transactions/${encodeURIComponent(id)}`);
export const readInvariants = () => call('/invariants');

/** Answers 'applied' or 'duplicate'. Sending the same object again is a repeated delivery. */
export const sendEvent = async (event) => (await call('/events', event)).status;
