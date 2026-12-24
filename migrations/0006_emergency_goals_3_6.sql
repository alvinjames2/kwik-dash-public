-- Emergency fund: first goal 3 months of expenses, full goal 6 months.
-- Both are computed live from the current total monthly expenses.
UPDATE savings_accounts
SET goal_months = 3,
    stretch_months = 6,
    notes = 'Goal = 3 months of expenses. Full goal = 6 months'
WHERE name = 'Emergency';
