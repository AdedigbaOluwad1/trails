export interface DashboardDispute {
  id: string;
  customer: string;
  reference: string;
  amount_minor: number;
  reason: string;
  scenario: string;
  transaction_status: string;
  sent: string;
  returned: boolean;
}

export interface DashboardAction {
  id: string;
  action_key: string;
  transaction: string;
  amount_minor: number;
  refund_reference: string;
  received_at: number;
}

export interface DashboardData {
  linked: boolean;
  transactions: number;
  disputes: DashboardDispute[];
  actions: DashboardAction[];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const naira = (minor: number) =>
  `₦${(minor / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;

const REASONS: Record<string, string> = {
  failed_charge: 'Debited, payment failed',
  duplicate: 'Duplicate charge',
  unauthorised: 'Unauthorised',
  refund_not_received: 'Refund not received',
  other: 'Other',
};

const CSS = `
:root,[data-theme=light]{--bg:#f6f8fb;--surface:#fff;--surface-2:#eef2f7;--border:#dde4ec;--text:#0a1f38;--text-2:#3e4f63;--text-3:#5b6b7f;--accent:#f57e20;--accent-soft:#fde8d7;--accent-text:#a8470a;--brand:#004185;--success:#117c44;--success-soft:#e6f6ec;--warning:#946200;--warning-soft:#fff4cc;--danger:#c92d38;--danger-soft:#fdebec;--info:#0b6bcb;--info-soft:#e5f0ff;--shadow:0 1px 2px rgba(0,25,51,.06)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#131314;--surface:#1c1c1e;--surface-2:#252527;--border:#333336;--text:#f4f4f5;--text-2:#bababf;--text-3:#94949b;--accent-soft:rgba(245,126,32,.16);--accent-text:#ffa25c;--brand:#a4c9f5;--success:#3dd68c;--success-soft:rgba(61,214,140,.12);--warning:#f5c542;--warning-soft:rgba(245,197,66,.14);--danger:#ff6369;--danger-soft:rgba(255,99,105,.14);--info:#52a9ff;--info-soft:rgba(82,169,255,.14);--shadow:none}}
[data-theme=dark]{--bg:#131314;--surface:#1c1c1e;--surface-2:#252527;--border:#333336;--text:#f4f4f5;--text-2:#bababf;--text-3:#94949b;--accent-soft:rgba(245,126,32,.16);--accent-text:#ffa25c;--brand:#a4c9f5;--success:#3dd68c;--success-soft:rgba(61,214,140,.12);--warning:#f5c542;--warning-soft:rgba(245,197,66,.14);--danger:#ff6369;--danger-soft:rgba(255,99,105,.14);--info:#52a9ff;--info-soft:rgba(82,169,255,.14);--shadow:none}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 'Figtree',ui-sans-serif,system-ui,sans-serif}
.shell{display:grid;grid-template-columns:232px 1fr;min-height:100vh}
aside{background:var(--surface);border-right:1px solid var(--border);padding:20px 16px;display:flex;flex-direction:column;gap:24px}
.brand{font:800 20px 'Nunito','Figtree',sans-serif;letter-spacing:-.01em;color:var(--text)}
.brand small{display:block;font:500 12px 'Figtree',sans-serif;color:var(--text-3);letter-spacing:0}
nav{display:flex;flex-direction:column;gap:2px}
nav a{padding:8px 12px;border-radius:8px;color:var(--text-2);text-decoration:none;font-weight:500}
nav a[aria-current=page]{background:var(--accent-soft);color:var(--accent-text);font-weight:600}
nav a:hover{background:var(--surface-2)}
nav a:focus-visible,button:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.foot{margin-top:auto;display:flex;flex-direction:column;gap:12px;color:var(--text-3);font-size:12px}
button{font:inherit;border:1px solid var(--border);background:var(--surface);color:var(--text);border-radius:8px;padding:6px 12px;cursor:pointer}
main{padding:28px 32px;max-width:1180px;width:100%}
header.top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:24px}
h1{font-size:22px;margin:0;font-weight:700}
h2{font-size:15px;margin:0 0 12px;font-weight:700}
.sub{color:var(--text-3);margin:2px 0 0}
.chip{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:3px 10px;font-size:12px;font-weight:600;background:var(--surface-2);color:var(--text-2)}
.chip.ok{background:var(--success-soft);color:var(--success)}
.chip.warn{background:var(--warning-soft);color:var(--warning)}
.chip.bad{background:var(--danger-soft);color:var(--danger)}
.chip.info{background:var(--info-soft);color:var(--info)}
.chip.accent{background:var(--accent-soft);color:var(--accent-text)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-bottom:24px}
.kpi{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;box-shadow:var(--shadow)}
.kpi span{color:var(--text-3);font-size:12px;font-weight:600}
.kpi strong{display:block;font-size:26px;font-weight:700;margin-top:4px;font-variant-numeric:tabular-nums}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;box-shadow:var(--shadow);margin-bottom:24px;overflow-x:auto}
table{border-collapse:collapse;width:100%;min-width:720px}
th{text-align:left;font-size:12px;color:var(--text-3);font-weight:600;padding:8px 12px;border-bottom:1px solid var(--border)}
td{padding:12px;border-bottom:1px solid var(--border);vertical-align:middle}
tr:last-child td{border-bottom:0}
td.num{font-variant-numeric:tabular-nums;text-align:right}
th.num{text-align:right}
code{font:12px 'Geist Mono',ui-monospace,monospace;color:var(--text-2)}
.empty{padding:24px;text-align:center;color:var(--text-3)}
@media (max-width:760px){.shell{grid-template-columns:1fr}aside{flex-direction:row;align-items:center;flex-wrap:wrap;border-right:0;border-bottom:1px solid var(--border)}.foot{margin:0 0 0 auto;flex-direction:row;align-items:center}main{padding:20px 16px}}
`;

const SCRIPT = `
(function(){
  var key='paystack-theme';
  try{var t=localStorage.getItem(key);if(t)document.documentElement.setAttribute('data-theme',t)}catch(e){}
  document.getElementById('theme').addEventListener('click',function(){
    var cur=document.documentElement.getAttribute('data-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
    var next=cur==='dark'?'light':'dark';
    document.documentElement.setAttribute('data-theme',next);
    try{localStorage.setItem(key,next)}catch(e){}
  });
  setTimeout(function(){location.reload()},8000);
})();
`;

function disputeRow(d: DashboardDispute) {
  const status = d.returned
    ? '<span class="chip ok">Money returned</span>'
    : d.sent === 'not sent'
      ? '<span class="chip">Not sent</span>'
      : d.sent.startsWith('sent (2')
        ? '<span class="chip info">With Trails</span>'
        : '<span class="chip bad">Send failed</span>';
  const txn =
    d.transaction_status === 'failed'
      ? '<span class="chip bad">failed</span>'
      : d.transaction_status === 'success'
        ? '<span class="chip ok">success</span>'
        : `<span class="chip warn">${esc(d.transaction_status)}</span>`;
  return `<tr><td><code>${esc(d.id)}</code></td><td>${esc(d.customer)}</td><td><code>${esc(d.reference)}</code></td><td>${txn}</td><td>${esc(REASONS[d.reason] ?? d.reason)}</td><td class="num">${naira(d.amount_minor)}</td><td>${status}</td></tr>`;
}

export function renderDashboard(data: DashboardData) {
  const returned = data.disputes.filter((d) => d.returned);
  const withTrails = data.disputes.filter((d) => d.sent.startsWith('sent (2') && !d.returned);
  const value = returned.reduce((sum, d) => sum + d.amount_minor, 0);
  const disputeRows = data.disputes.map(disputeRow).join('');
  const actionRows = data.actions
    .map(
      (a) =>
        `<tr><td><code>${esc(a.id)}</code></td><td>${esc(a.action_key)}</td><td><code>${esc(a.transaction)}</code></td><td class="num">${naira(a.amount_minor)}</td><td><code>${esc(a.refund_reference)}</code></td><td>${new Date(a.received_at).toLocaleTimeString('en-NG')}</td></tr>`,
    )
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Paystack dashboard</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700&family=Nunito:wght@800&family=Geist+Mono&display=swap" rel="stylesheet"><style>${CSS}</style></head><body><div class="shell"><aside><div class="brand">paystack<small>Simulated client</small></div><nav aria-label="Main"><a href="#disputes" aria-current="page">Disputes</a><a href="#actions">Refunds from Trails</a></nav><div class="foot"><span>${data.linked ? '<span class="chip ok">Linked to Trails</span>' : '<span class="chip warn">Not linked</span>'}</span><button id="theme" type="button">Toggle theme</button></div></aside><main><header class="top"><div><h1>Disputes</h1><p class="sub">Customer disputes sent to Trails, and the refunds it asked us to make.</p></div></header><section class="kpis" aria-label="Summary"><div class="kpi"><span>Transactions</span><strong>${data.transactions}</strong></div><div class="kpi"><span>Disputes raised</span><strong>${data.disputes.length}</strong></div><div class="kpi"><span>With Trails</span><strong>${withTrails.length}</strong></div><div class="kpi"><span>Refunds made</span><strong>${data.actions.length}</strong></div><div class="kpi"><span>Money returned</span><strong>${naira(value)}</strong></div></section><section id="disputes" class="card"><h2>Disputes raised by customers</h2><table><thead><tr><th>Dispute</th><th>Customer</th><th>Transaction</th><th>Payment</th><th>Reason</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>${disputeRows || '<tr><td colspan="7" class="empty">No disputes yet.</td></tr>'}</tbody></table></section><section id="actions" class="card"><h2>Refunds received from Trails</h2><table><thead><tr><th>Action</th><th>Type</th><th>Transaction</th><th class="num">Amount</th><th>Refund</th><th>Received</th></tr></thead><tbody>${actionRows || '<tr><td colspan="6" class="empty">Nothing yet. Approved actions from Trails appear here.</td></tr>'}</tbody></table></section></main></div><script>${SCRIPT}</script></body></html>`;
}
