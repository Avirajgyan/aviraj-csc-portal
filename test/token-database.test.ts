// Explicitly opt-in to a disposable LOCAL database. Never use hosted PG* variables.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import postgres from "postgres";

const socket = process.env["LOCAL_CSC_TEST_SOCKET"];
const enabled = socket?.startsWith("/tmp/csc-token-tests-") === true;
describe.skipIf(!enabled)("pending token migration — isolated PostgreSQL", () => {
  const db = postgres({ host: socket ?? "/tmp/csc-token-tests-disabled", port: 55437, username: "lovable", password: "", ssl: false, database: "ags_token_test", max: 12 });
  afterAll(async () => { await db.end(); });
  beforeAll(async () => {
    await db.unsafe(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
      CREATE SEQUENCE public.token_seq;
      CREATE TABLE public.customer_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), token_no bigint UNIQUE DEFAULT nextval('token_seq'),
        token_code text, customer_name text NOT NULL, mobile text NOT NULL CHECK(mobile ~ '^[0-9]{10}$'),
        account_no text, work_type text NOT NULL, description text, referral_mobile text, referral_name text,
        documents text[] DEFAULT '{}', status text DEFAULT 'pending', created_at timestamptz DEFAULT now(), done_at timestamptz,
        CONSTRAINT customer_tokens_status_check CHECK(status IN ('pending','done'))
      );
      INSERT INTO public.customer_tokens(customer_name,mobile,work_type,status) VALUES
        ('Fixture 1','9876500001','Office Work','pending'), ('Fixture 2','9876500002','Office Work','done'),
        ('Fixture 3','9876500003','Cash Deposit','pending'), ('Fixture 4','9876500004','Cash Withdrawal','done');`);
    const before = await db`select * from public.customer_tokens order by id`;
    await db.unsafe(readFileSync(".lovable/pending-token-migration.sql", "utf8"));
    const after = await db`select * from public.customer_tokens order by id`;
    expect(after).toEqual(before);
    expect(after).toHaveLength(4);
  });
  it("serializes simultaneous normalised mobile+work requests and stores exactly one open token", async () => {
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => db`
      select public.create_token('Concurrent fixture', ${i % 2 ? '+91 98765-00111' : '9876500111'}, '', 'Office Work', '', '', '', '{}')`));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rows = await db`select count(*)::int as n from public.customer_tokens where mobile='9876500111' and status <> 'done'`;
    expect(rows[0]?.["n"]).toBe(1);
  });
  it("unique index also prevents an Admin insert from duplicating an open token", async () => {
    await expect(db`insert into public.customer_tokens(customer_name,mobile,work_type) values ('Duplicate','9876500001','Office Work')`).rejects.toMatchObject({ code: "23505" });
  });
  it("allows called/serving and a fresh token after completion, preserving old records", async () => {
    await db`update public.customer_tokens set status='called' where mobile='9876500111'`;
    await db`update public.customer_tokens set status='serving' where mobile='9876500111'`;
    await db`update public.customer_tokens set status='done',done_at=now() where mobile='9876500111'`;
    await db`select public.create_token('Next fixture','91 9876500111','','Office Work','','','','{}')`;
    const rows = await db`select status from public.customer_tokens where mobile='9876500111' order by token_no`;
    expect(rows.map((r) => r["status"])).toEqual(["done", "pending"]);
  });
  it("rejects incomplete, excess and invalid numbers without storing them", async () => {
    for (const mobile of ['98765', '987650011122', '1234567890']) {
      await expect(db`select public.create_token('Bad fixture',${mobile},'','Office Work','','','','{}')`).rejects.toThrow("Mobile number invalid");
    }
  });
});