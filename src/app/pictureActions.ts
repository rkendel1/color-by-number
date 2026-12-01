import { loadPage, type Picture } from "../pictures";
import type { BatchStore } from "../engine/store";
import { userPictureKey, type PictureCatalog } from "../pictures/catalog";
import type { ProjectRepository } from "../projects/repository";
import { navigate } from "./router";

/** Opens a picture: resumes its project if one exists, otherwise creates exactly one. Never touches another project. */
export async function openPicture(repo: ProjectRepository, picture: Picture): Promise<void> {
  const page = loadPage(picture.id)!;
  await repo.settle();
  const meta = await repo.openPicture(picture, page.regions.length);
  navigate({ name: "color", projectId: meta.id });
}

/** Opens a picture someone made from a photo (resumes its project, or begins one). */
export async function openUserPicture(repo: ProjectRepository, catalog: PictureCatalog, id: string): Promise<void> {
  const picture = await catalog.resolve(id);
  if (!picture) return;
  await repo.settle();
  const meta = await repo.openPicture({ id }, picture.page.regions.length);
  navigate({ name: "color", projectId: meta.id });
}

/**
 * Deletes a picture made from a photo, with every project on it and the stored original photo. Waits for saves in
 * flight first so nothing can bring a project back.
 */
export async function deleteUserPicture(repo: ProjectRepository, store: BatchStore, catalog: PictureCatalog, id: string): Promise<void> {
  await repo.settle();
  for (const project of (await repo.list()).filter((m) => m.pictureId === id)) await repo.remove(project.id);
  await store.delete(userPictureKey(id));
  catalog.forget(id);
}
