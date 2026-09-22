-- Optional JPEG previews share the original attachment's authorization and lifecycle.
-- Their opaque object key is storage_key || '.preview'; old attachments remain valid.
ALTER TABLE chat_attachments ADD COLUMN preview_byte_size INTEGER NOT NULL DEFAULT 0
    CHECK (preview_byte_size BETWEEN 0 AND 262144 AND (preview_byte_size=0 OR kind='image'));
