-- Support tickets classified before the classifier learned that subscription
-- complaints (too much arriving, upsells, "don't need any more") aren't product
-- feedback. Tickets on a product card whose main issue isn't a product property
-- are read again, ahead of the unread backlog. Runs once (migrations are recorded): afterwards they are
-- 'done' again with the new classification.
UPDATE plm_support_tickets SET status = 'recheck', updated_at = now()
 WHERE source = 'gorgias' AND status = 'done' AND product_feedback AND coalesce(issue, 'other') IN ('value', 'other');
