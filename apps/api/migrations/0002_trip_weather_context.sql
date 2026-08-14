ALTER TABLE trips ADD COLUMN air_pressure_hpa REAL
    CHECK (air_pressure_hpa IS NULL OR air_pressure_hpa BETWEEN 800 AND 1100);
ALTER TABLE trips ADD COLUMN weather_summary TEXT;
ALTER TABLE trips ADD COLUMN weather_source TEXT;
ALTER TABLE trips ADD COLUMN weather_observed_at TEXT;
