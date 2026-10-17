-- Custom profile cover ("banner"): a wide header image uploaded and cached
-- exactly like the avatar (`banners/{user_id}/{uuid}.{ext}` in storage,
-- `POST /api/users/me/banner/presign` + local upload fallback), persisted as
-- `bannerUrl` on the profile. NULL means "no custom cover" (plain profile).
ALTER TABLE users ADD COLUMN banner_url TEXT;
