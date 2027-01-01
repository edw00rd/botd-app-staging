export default {
  "version": 1,
  "environment": "lab",
  "applications": {
    "academy": {
      "fingerprint": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "datasets": [
        "shared-core"
      ],
      "routes": [
        "operations"
      ],
      "minimum_auth": "mtls"
    },
    "playbook-studio": {
      "fingerprint": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "datasets": [
        "shared-core"
      ],
      "routes": [
        "operations"
      ],
      "minimum_auth": "mtls"
    },
    "heimdall": {
      "fingerprint": "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
      "datasets": [
        "auth-events"
      ],
      "routes": [
        "identity"
      ],
      "minimum_auth": "mtls-token"
    },
    "yggdrasil": {
      "fingerprint": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      "datasets": [
        "identity"
      ],
      "routes": [
        "identity"
      ],
      "minimum_auth": "mtls-token"
    },
    "niu-heimar": {
      "fingerprint": "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
      "datasets": [
        "observatory"
      ],
      "routes": [
        "operations"
      ],
      "minimum_auth": "mtls"
    },
    "saikujo": {
      "fingerprint": "1111111111111111111111111111111111111111111111111111111111111111",
      "datasets": [
        "workshop"
      ],
      "routes": [
        "operations"
      ],
      "minimum_auth": "mtls-token"
    }
  },
  "datasets": {
    "shared-core": {
      "kind": "postgres",
      "min_hours": 1,
      "max_days": 90
    },
    "auth-events": {
      "kind": "artifact",
      "min_hours": 1,
      "max_days": 90
    },
    "identity": {
      "kind": "postgres",
      "min_hours": 1,
      "max_days": 90
    },
    "observatory": {
      "kind": "sqlite",
      "min_hours": 1,
      "max_days": 90
    },
    "workshop": {
      "kind": "sqlite",
      "min_hours": 1,
      "max_days": 90
    }
  }
};
