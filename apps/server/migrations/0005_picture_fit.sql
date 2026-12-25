-- How well a found picture serves as the picture of its card, from 1 to 5. Null means not judged yet: chosen by
-- the reader, drawn from the facts, or stored before this was asked. The last kind is judged at the next start.
ALTER TABLE card_images ADD COLUMN fit INTEGER CHECK (fit BETWEEN 1 AND 5);
