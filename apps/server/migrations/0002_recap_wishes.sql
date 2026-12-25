-- JSON `PictureWish[]` of the pipeline. `recap_pictures` turns each one into a picture block or drops it.
-- Never sent to a device.
ALTER TABLE recaps ADD COLUMN wishes TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(wishes));
