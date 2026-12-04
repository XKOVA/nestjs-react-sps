-- NULL is reserved for encrypted non-authority financial work/fences.
-- Session/proof/authorization records retain their explicit bounded expiries.
ALTER TABLE helper_records ALTER COLUMN expires_at DROP NOT NULL;
