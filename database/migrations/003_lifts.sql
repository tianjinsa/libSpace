-- Preserve the existing west car, including its passengers and last stop.
UPDATE ls_world
SET lift = JSON_OBJECT(
  'EL01', lift,
  'EL02', JSON_OBJECT('floor', 'F03', 'people', 0, 'direction', '停靠', 'door', '开'),
  'EL03', JSON_OBJECT('floor', 'F06', 'people', 0, 'direction', '停靠', 'door', '开')
), revision = revision + 1
WHERE id = 1 AND JSON_CONTAINS_PATH(lift, 'one', '$.floor');
