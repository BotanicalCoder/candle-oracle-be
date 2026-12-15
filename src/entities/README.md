# Entities

This folder owns concrete entity definitions.

- `sequelize/` contains persistence entities that map application records to database tables.
- Domain-only contracts still live in `src/types` until they are gradually promoted into richer domain entities.

Data-access modules can import these classes to initialize tables and run queries. Domain and application code should depend on types and repository contracts instead of importing Sequelize entities directly.
