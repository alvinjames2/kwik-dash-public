-- What each person typed into the Calculator tab, as one saved form. Starts empty.
CREATE TABLE calculator (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL -- JSON, in dollars, hours and percents as typed; the fields are in src/calculator.ts
);
