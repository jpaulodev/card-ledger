import './chaos-view.js';
import { forgetSent } from './send.js';
import {
  $,
  addCompany,
  attempt,
  companySelect,
  loadCompanies,
  refresh,
  setOpenPurchase,
} from './view.js';

companySelect.addEventListener('change', () => {
  forgetSent();
  setOpenPurchase(null);
  attempt(refresh);
});

$('#new-company').addEventListener('click', () =>
  attempt(async () => {
    await addCompany();
    forgetSent();
    await refresh();
  }),
);

attempt(async () => {
  await loadCompanies();
  if (companySelect.length === 0) await addCompany();
  await refresh();
});
