// What somebody applies to a cluster for Loft: a ServiceAccount, what it may do, and a token that doesn't run out. The
// roles have what the tools need and no more. RBAC can't take anything away from a role, so all that may be read is named,
// and Secrets are not.

const READ = `  - apiGroups: [""]
    resources: [configmaps, endpoints, events, limitranges, namespaces, nodes, persistentvolumeclaims, persistentvolumes, pods, pods/log, replicationcontrollers, resourcequotas, serviceaccounts, services]
    verbs: [get, list, watch]
  - apiGroups: [admissionregistration.k8s.io, apiextensions.k8s.io, apiregistration.k8s.io, apps, autoscaling, batch, discovery.k8s.io, events.k8s.io, gateway.networking.k8s.io, metrics.k8s.io, networking.k8s.io, policy, scheduling.k8s.io, storage.k8s.io]
    resources: ["*"]
    verbs: [get, list, watch]
  # Custom resources. Add the groups of your own, and take out those that you don't have.
  - apiGroups: [helm.toolkit.fluxcd.io, image.toolkit.fluxcd.io, kustomize.toolkit.fluxcd.io, notification.toolkit.fluxcd.io, source.toolkit.fluxcd.io, source.extensions.fluxcd.io, acme.cert-manager.io, cert-manager.io, externaldns.k8s.io, monitoring.coreos.com, postgresql.cnpg.io, traefik.io]
    resources: ["*"]
    verbs: [get, list, watch]
`;

const CHANGE = `  - apiGroups: [""]
    resources: [configmaps, persistentvolumeclaims, pods, services]
    verbs: [create, patch, delete]
  - apiGroups: [apps, autoscaling, batch, networking.k8s.io, policy]
    resources: [cronjobs, daemonsets, deployments, horizontalpodautoscalers, ingresses, jobs, networkpolicies, poddisruptionbudgets, statefulsets]
    verbs: [create, patch, delete]
  - apiGroups: [apps]
    resources: [deployments/scale, statefulsets/scale]
    verbs: [get, patch]
  # Reconcile, suspend and resume.
  - apiGroups: [helm.toolkit.fluxcd.io, kustomize.toolkit.fluxcd.io, source.toolkit.fluxcd.io]
    resources: ["*"]
    verbs: [patch]
  # Commands in containers. Whoever may run them gets to all that a container has, Secrets too. Leave it out if agents don't need it.
  - apiGroups: [""]
    resources: [pods/exec]
    verbs: [create, get]
`;

const manifestOf = (name: string, rules: string): string => `apiVersion: v1
kind: Namespace
metadata:
  name: loft
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: ${name}
  namespace: loft
---
apiVersion: v1
kind: Secret
type: kubernetes.io/service-account-token
metadata:
  name: ${name}
  namespace: loft
  annotations:
    kubernetes.io/service-account.name: ${name}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRole
metadata:
  name: ${name}
rules:
${rules}---
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: ${name}
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: ClusterRole
  name: ${name}
subjects:
  - kind: ServiceAccount
    name: ${name}
    namespace: loft
`;

/** Finds what is wrong, and changes nothing. */
export const READER = manifestOf("loft-reader", READ);
/** Reads, and changes what people mostly run there. */
export const OPERATOR = manifestOf("loft-operator", `${READ}${CHANGE}`);

/** Prints the token that one of them has. */
export const tokenCommand = (name: "loft-operator" | "loft-reader"): string =>
  `kubectl -n loft get secret ${name} -o jsonpath='{.data.token}' | base64 -d`;
