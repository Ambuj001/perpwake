// Integer tinybars. The UTC day is fixed when a signed payment is authorized.
export function spendingBudget(db, clock = () => new Date()) {
  db.exec(`CREATE TABLE IF NOT EXISTS spending_limits(agent TEXT PRIMARY KEY, cap INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS report_spend(tx TEXT PRIMARY KEY,agent TEXT NOT NULL,day TEXT NOT NULL,
      amount INTEGER NOT NULL,payer TEXT NOT NULL,seller TEXT NOT NULL,state TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS report_spend_agent_day ON report_spend(agent,day)`);
  function status(agent, day = clock().toISOString().slice(0,10)) {
    const cap = db.prepare("SELECT cap FROM spending_limits WHERE agent=?").get(agent)?.cap ?? 0;
    const rows = db.prepare("SELECT tx,amount,state FROM report_spend WHERE agent=? AND day=? ORDER BY rowid DESC").all(agent,day);
    let spent=0, pending=0;
    for (const row of rows) {
      if(row.state==="confirmed") spent+=row.amount;
      if(row.state==="pending") pending+=row.amount;
    }
    return {day,cap,spent,pending,remaining:Math.max(0,cap-spent-pending),receipts:rows.slice(0,20)};
  }
  function set(agent,cap) {
    if(!Number.isSafeInteger(cap) || cap<0 || cap>1e12) throw Error("Daily limit must be 0 to 10,000 HBAR.");
    db.prepare("INSERT INTO spending_limits VALUES(?,?) ON CONFLICT(agent) DO UPDATE SET cap=excluded.cap").run(agent,cap);
    return status(agent);
  }
  function reserve(agent,tx,amount,payer,seller) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const today=status(agent);
      if(!Number.isSafeInteger(amount) || amount<=0 || amount>today.remaining) throw Error("Daily spending limit exceeded.");
      db.prepare("INSERT INTO report_spend VALUES(?,?,?,?,?,?, 'pending')").run(tx,agent,today.day,amount,payer,seller);
      db.exec("COMMIT");
    } catch(error) { db.exec("ROLLBACK"); throw error; }
  }
  return {status,set,reserve};
}
