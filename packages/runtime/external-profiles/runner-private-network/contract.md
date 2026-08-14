# Runner-private network profile v1

This additive profile authorizes exactly one application container, one database container, and one runner-owned internal network. The network has no published ports and Docker's internal-network flag blocks external egress. The database is reachable only through the fixed internal alias `db`.

The application containment template is an unchanged external-runtime v2 plan whose `network:none` value describes the strict baseline. It is not emitted as a v2 execution claim. This profile separately and explicitly authorizes the one private network and database sidecar, and it uses distinct plan, authority, observation, policy, subject, attestation, and envelope formats.

Both images are immutable content IDs. Database environment and readiness arguments are portable commitments, not raw values. The signed observation binds the genuine v1 host-launch evidence artifact, inspected application/database/network facts, readiness proof, and exact zero-residue cleanup for both containers, the network, and temporary configuration.

Version 1 proves caught execution and cleanup mechanics. Abrupt host-process death recovery is explicitly not claimed and remains a production gate. It does not weaken external-runtime v2, use DDEV, publish a port, permit internet access, prove image origin, or establish audit/docs/localization/release currentness.
