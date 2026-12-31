-- Existing device grants retain the permissions shown on their approval page.
ALTER TABLE mobile_devices ADD COLUMN inbox_access INTEGER NOT NULL DEFAULT 0 CHECK (inbox_access IN (0,1));
