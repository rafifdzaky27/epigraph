-- Recaps that asked for no picture get their parts written once more, like recaps of an earlier version.
UPDATE recaps SET body = json_set(body, '$.version', 1) WHERE wishes = '[]';
