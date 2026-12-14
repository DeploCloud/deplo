-- Projects still in the seeded order (Development, Preview, Production) list Production first.
UPDATE environments e SET position = CASE e.position WHEN 0 THEN 2 ELSE 0 END
WHERE ((e.position = 0 AND e.kind = 'development') OR (e.position = 2 AND e.kind = 'production'))
  AND EXISTS (SELECT 1 FROM environments d WHERE d.project_id = e.project_id AND d.position = 0 AND d.kind = 'development')
  AND EXISTS (SELECT 1 FROM environments p WHERE p.project_id = e.project_id AND p.position = 2 AND p.kind = 'production');
