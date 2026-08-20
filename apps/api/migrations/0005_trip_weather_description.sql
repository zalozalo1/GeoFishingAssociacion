ALTER TABLE trips ADD COLUMN weather_description TEXT
    CHECK (weather_description IS NULL OR length(weather_description) <= 1000);
