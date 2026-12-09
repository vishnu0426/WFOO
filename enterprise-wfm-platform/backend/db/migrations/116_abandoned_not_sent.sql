-- "No abandoned count was sent" and "nobody abandoned" are different things. Both were stored as 0, which made abandonment look better than it was.
-- From now on NULL means not sent. Rows already stored keep their 0: there is no telling which of them were never sent.
ALTER TABLE interval_history ALTER COLUMN abandoned DROP NOT NULL;
ALTER TABLE interval_history ALTER COLUMN abandoned DROP DEFAULT;
