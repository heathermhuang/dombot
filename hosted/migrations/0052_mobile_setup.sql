-- Only newly approved phones may submit imports and connect registrars.
ALTER TABLE mobile_devices ADD COLUMN setup_access INTEGER NOT NULL DEFAULT 0 CHECK (setup_access IN (0,1));
