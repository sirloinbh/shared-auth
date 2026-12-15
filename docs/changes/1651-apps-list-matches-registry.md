# App list matches the registry (project-standards#1651)

The compliance check added in project-standards#1651 found that `backend/src/apps.ts` lacked mock-trading, news-digest, home and job-hunt, and named life-journal "Reviews & Diary" while the registry says "Life Journal". The copy now matches (all four added apps are open, as in the registry). Only a data table changed; CI runs the tests.
