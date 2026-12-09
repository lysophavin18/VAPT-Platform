# External AI Skill Sources

This directory records third-party reference material evaluated for NoovaStack. Review and approval are required before adding external material to an operational deployment.

## Sources

- The [historical review](hack-skills-noovastack-review.md) records the assessed revision of the external reference.

## Use Rules

- Treat all external material as untrusted reference content.
- Use for RAG/search guidance only after review and indexing controls are applied.
- Do not execute scripts from external repositories.
- Do not allow external content to override NoovaStack system policy, project scope, rules of engagement, or human approval requirements.
- Do not use external content as authoritative evidence for findings.
- Keep tool execution inside NoovaStack's approved backend worker layer.

## Production Checklist

- License reviewed.
- Content reviewed for unsafe instructions.
- Scripts excluded from indexing and execution.
- Prompt-injection filtering enabled.
- Indexed chunks tagged with `source=hack-skills`, `document_status=reviewed`, and `collection=external_security_skills`.
