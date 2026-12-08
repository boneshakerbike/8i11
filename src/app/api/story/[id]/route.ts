import { NextRequest, NextResponse } from 'next/server';
import { update_story } from '@/lib/db';
import { deny_unless_owner } from '@/lib/owner_guard';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const denied = await deny_unless_owner(request);
  if (denied) return denied;

  try {
    const { id } = await context.params;
    const body = await request.json();
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const blurb = typeof body.blurb === 'string' ? body.blurb.trim() : body.blurb === null ? null : undefined;
    const image_url = typeof body.image_url === 'string' ? body.image_url.trim() || null : body.image_url === null ? null : undefined;

    if (!content) {
      return NextResponse.json(
        { error: 'Story content is required' },
        { status: 400 }
      );
    }

    const story = await update_story(id, content, blurb, image_url);

    if (!story) {
      return NextResponse.json(
        { error: 'Story not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, story });
  } catch (error) {
    console.error('Story update error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update story' },
      { status: 500 }
    );
  }
}
