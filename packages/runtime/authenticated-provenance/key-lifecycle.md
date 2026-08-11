# Key and Policy Lifecycle

Policies are immutable records. Rotation and revocation happen by issuing a new policy through the external authority channel, normally with a higher generation:

1. Create or provision the replacement Ed25519 key outside this package.
2. Add its public key as an active `evidence-runner` entry.
3. Mark superseded or compromised keys `revoked` when policy requires it.
4. Increment the generation and compute the new immutable policy digest.
5. Distribute and select that digest through the external authority channel.
6. Make signers use the replacement private key and verifiers use the selected current policy and digest.

The package does not mutate policies, discover a later generation, or decide which generation is current. A higher generation is meaningful only because an external authority selected it. An attacker who can make a verifier select an older valid digest can roll verification back; version 1 does not prevent that.

An old attestation may remain cryptographically verifiable against an explicitly selected archived policy and digest. That establishes historical cryptographic consistency with that archived policy, not current authorization. Current verification requires the caller's externally selected current policy anchor. Because version 1 has no trusted timestamp, it cannot determine whether a signature was made before or after rotation or revocation.

Private-key generation, custody, access control, backup, destruction, HSM/KMS use, compromise detection, emergency revocation, incident response, audit logging, and policy publication are integration responsibilities. A future integration may provide those facilities without weakening this package's external-anchor rule.
