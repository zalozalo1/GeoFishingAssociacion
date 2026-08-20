ALTER TABLE trips ADD COLUMN air_temperature_c REAL
    CHECK (air_temperature_c IS NULL OR air_temperature_c BETWEEN -100 AND 70);
ALTER TABLE trips ADD COLUMN wind_speed_kph REAL
    CHECK (wind_speed_kph IS NULL OR wind_speed_kph BETWEEN 0 AND 500);
