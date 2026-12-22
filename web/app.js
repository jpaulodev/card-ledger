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
  setOpenPurchase(null);
  attempt(refresh);
});

$('#new-company').addEventListener('click', () =>
  attempt(async () => {
    await addCompany();
    await refresh();
  }),
);

attempt(async () => {
  await loadCompanies();
  if (companySelect.length === 0) await addCompany();
  await refresh();
});
