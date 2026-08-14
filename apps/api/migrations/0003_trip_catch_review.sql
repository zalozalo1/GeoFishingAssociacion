ALTER TABLE trips ADD COLUMN catch_rating INTEGER
    CHECK (
        catch_rating IS NULL
        OR (typeof(catch_rating) = 'integer' AND catch_rating BETWEEN 1 AND 5)
    );
ALTER TABLE trips ADD COLUMN catch_review TEXT
    CHECK (catch_review IS NULL OR length(catch_review) <= 2000);
